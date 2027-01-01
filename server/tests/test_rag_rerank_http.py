"""Zero-provider counterexamples for the Legacy rerank HTTP lifecycle."""
from __future__ import annotations

import asyncio
from contextlib import AsyncExitStack
import json
import ssl
import threading
import time

import httpx
import pytest

from server.rag.reranker import RerankDocument, RerankService

_REAL_TRANSPORT = httpx.AsyncHTTPTransport.handle_async_request


@pytest.fixture(autouse=True)
def isolated_rerank_env(monkeypatch):
    import os

    for name in list(os.environ):
        if name.startswith(('RERANK_', 'RAG_RERANK_', 'OPENROUTER_', 'LLM_GATEWAY_')) or name.upper() in (
            'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY', 'SSL_CERT_FILE', 'SSL_CERT_DIR', 'SSLKEYLOGFILE'
        ):
            monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv('LLM_GATEWAY_URL', 'https://offline.test/v1')
    monkeypatch.setenv('LLM_GATEWAY_KEY', 'synthetic-a')
    monkeypatch.setenv('RAG_RERANK_LLM_MODEL', 'offline-model')
    # Deny external transport even if an individual test forgets its fake.
    async def denied(*_args, **_kwargs):
        raise AssertionError('real_transport_forbidden')
    monkeypatch.setattr(httpx.AsyncHTTPTransport, 'handle_async_request', denied)


def install_fake(monkeypatch):
    constructed, posts, closed = [], [], []
    original_init = httpx.AsyncClient.__init__
    original_close = httpx.AsyncClient.aclose

    def init(self, **kwargs):
        constructed.append(self)
        original_init(self, **kwargs)

    async def close(self):
        closed.append(self)
        await original_close(self)

    async def post(self, url, **kwargs):
        posts.append((self, str(url), kwargs))
        return httpx.Response(200, request=httpx.Request('POST', url), json={
            'choices': [{'message': {'content': '{"results":[{"index":1,"score":1},{"index":0,"score":0}]}'}}],
            'results': [{'index': 1, 'relevance_score': 1}, {'index': 0, 'relevance_score': 0}],
        })

    monkeypatch.setattr(httpx.AsyncClient, '__init__', init)
    monkeypatch.setattr(httpx.AsyncClient, 'aclose', close)
    monkeypatch.setattr(httpx.AsyncClient, 'post', post)
    monkeypatch.setattr(ssl, 'create_default_context', lambda **_: ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT))
    return constructed, posts, closed


async def rerank(service, *, provider='llm', model='offline-model'):
    return await service.rerank('synthetic question', [RerankDocument('a', 'alpha'), RerankDocument('b', 'beta')],
                                provider=provider, model=model, top_n=2)


@pytest.mark.asyncio
async def test_native_reuses_one_client_and_has_explicit_close(monkeypatch):
    constructed, posts, closed = install_fake(monkeypatch)
    service = RerankService()
    for _ in range(3):
        result = await rerank(service)
        assert result.provider == 'llm' and result.items[0].chunk_id == 'b'
        assert result.timeout_budget_ms == 5000 and not result.warning
    assert len(posts) == 3
    assert len(constructed) == 1
    assert closed == []
    await service.aclose()
    assert closed == constructed


@pytest.mark.asyncio
async def test_slow_ca_preparation_is_cancellable_before_dispatch(monkeypatch):
    constructed, posts, _ = install_fake(monkeypatch)
    worker_started, worker_release = threading.Event(), threading.Event()
    def slow_context(**_):
        worker_started.set()
        assert worker_release.wait(1)
        return ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    monkeypatch.setattr(ssl, 'create_default_context', slow_context)
    monkeypatch.setenv('RAG_RERANK_TIMEOUT_SECONDS', '.03')
    # A real thread releases even if the old implementation blocks the event loop.
    timer = threading.Timer(.15, worker_release.set)
    timer.start()
    service = RerankService()
    started = time.perf_counter()
    try:
        result = await rerank(service)
        elapsed = time.perf_counter() - started
        assert worker_started.is_set()
        assert result.fallback_reason == 'timeout_budget_exhausted'
        assert elapsed < .12
        assert not constructed and not posts
    finally:
        worker_release.set()
        timer.join()
        if hasattr(service, 'aclose'):
            await service.aclose()


@pytest.mark.asyncio
async def test_rerank_service_is_a_scoped_resource(monkeypatch):
    constructed, _, closed = install_fake(monkeypatch)
    async with RerankService() as service:
        await rerank(service)
    assert closed == constructed and all(client.is_closed for client in constructed)


@pytest.mark.asyncio
@pytest.mark.parametrize('changed', ['url', 'credential', 'model', 'ssl', 'proxy', 'timeout'])
async def test_identity_changes_never_reuse_previous_client(monkeypatch, changed):
    constructed, posts, _ = install_fake(monkeypatch)
    async with RerankService() as service:
        await rerank(service)
        if changed == 'url':
            monkeypatch.setenv('LLM_GATEWAY_URL', 'https://second.offline.test/v1')
        elif changed == 'credential':
            monkeypatch.setenv('LLM_GATEWAY_KEY', 'synthetic-b')
        elif changed == 'ssl':
            monkeypatch.setenv('SSL_CERT_FILE', 'synthetic-nonexistent-ca.pem')
        elif changed == 'proxy':
            monkeypatch.setenv('HTTPS_PROXY', 'http://synthetic-proxy.test:8080')
        elif changed == 'timeout':
            monkeypatch.setenv('RAG_RERANK_TIMEOUT_SECONDS', '4')
        await rerank(service, model='offline-other' if changed == 'model' else 'offline-model')
        assert len(constructed) == 2 and posts[0][0] is not posts[1][0]
        if changed == 'credential':
            assert posts[0][2]['headers']['Authorization'] == 'Bearer synthetic-a'
            assert posts[1][2]['headers']['Authorization'] == 'Bearer synthetic-b'
        assert 'synthetic-a' not in repr(service._http_clients._entries)


@pytest.mark.asyncio
async def test_concurrent_leases_share_initialization_and_cancel_independently(monkeypatch):
    constructed, _, closed = install_fake(monkeypatch)
    entered, release = asyncio.Event(), asyncio.Event()
    callers = 0
    async def waiting(self, url, **kwargs):
        nonlocal callers
        callers += 1
        if callers == 2:
            entered.set()
        await release.wait()
        return httpx.Response(200, request=httpx.Request('POST', url), json={
            'choices': [{'message': {'content': '{"results":[{"index":1,"score":1}]}'}}]})
    monkeypatch.setattr(httpx.AsyncClient, 'post', waiting)
    service = RerankService()
    one, two = asyncio.create_task(rerank(service)), asyncio.create_task(rerank(service))
    await asyncio.wait_for(entered.wait(), 1)
    one.cancel()
    with pytest.raises(asyncio.CancelledError):
        await one
    assert len(constructed) == 1 and not closed
    shutdown = asyncio.create_task(service.aclose())
    try:
        await asyncio.sleep(0)
        assert not shutdown.done() and not closed
        rejected = await rerank(service)
        assert rejected.provider == 'none' and callers == 2
        release.set()
        assert (await two).items[0].chunk_id == 'b'
    finally:
        release.set()
        await asyncio.gather(two, shutdown, return_exceptions=True)
    await service.aclose()  # Idempotent.
    assert closed == constructed


@pytest.mark.asyncio
async def test_pool_capacity_never_evicts_borrowed_clients(monkeypatch):
    from server.rag.rerank_http import RerankHttpClients

    constructed, _, closed = install_fake(monkeypatch)
    pool = RerankHttpClients()
    def lease(number):
        return pool.lease(target='test', url=f'https://{number}.offline.test',
                          credential='synthetic', model='test', timeout=httpx.Timeout(5))
    async with AsyncExitStack() as stack:
        contexts = [lease(i) for i in range(4)]
        for context in contexts:
            await stack.enter_async_context(context)
        with pytest.raises(RuntimeError, match='capacity_exhausted'):
            async with lease(4):
                pytest.fail('capacity must fail before constructing another client')
        assert len(constructed) == 4 and not closed
    async with lease(4):
        assert len(constructed) == 5 and closed == constructed[:1]
    await pool.aclose()
    assert len(closed) == 5 and all(client.is_closed for client in constructed)


@pytest.mark.asyncio
async def test_other_event_loop_cannot_borrow_client(monkeypatch):
    _, posts, _ = install_fake(monkeypatch)
    async with RerankService() as service:
        assert (await rerank(service)).provider == 'llm'
        other = await asyncio.to_thread(lambda: asyncio.run(rerank(service)))
        assert other.provider == 'none' and other.warning
        assert len(posts) == 1


@pytest.mark.asyncio
async def test_changed_environment_during_preparation_never_dispatches(monkeypatch):
    constructed, posts, _ = install_fake(monkeypatch)
    worker_started, release = threading.Event(), threading.Event()
    def held_context(**_):
        worker_started.set()
        assert release.wait(1)
        return ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    monkeypatch.setattr(ssl, 'create_default_context', held_context)
    async with RerankService() as service:
        task = asyncio.create_task(rerank(service))
        try:
            assert await asyncio.to_thread(worker_started.wait, 1)
            monkeypatch.setenv('SSL_CERT_FILE', 'changed-during-local-preparation.pem')
            release.set()
            result = await task
            assert result.provider == 'none' and not constructed and not posts
        finally:
            release.set()
            await task


@pytest.mark.asyncio
async def test_mock_wire_cookies_and_auth_do_not_cross_calls(monkeypatch):
    seen = []
    async def fake_wire(self, request):
        seen.append(request)
        return httpx.Response(200, headers={'set-cookie': 'synthetic_session=unexpected; Path=/'}, json={
            'choices': [{'message': {'content': '{"results":[{"index":1,"score":1}]}'}}]})
    monkeypatch.setattr(httpx.AsyncHTTPTransport, 'handle_async_request', fake_wire)
    monkeypatch.setattr(ssl, 'create_default_context', lambda **_: ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT))
    async with RerankService() as service:
        for _ in range(3):
            assert (await rerank(service)).provider == 'llm'
    assert len(seen) == 3
    assert all('cookie' not in request.headers for request in seen)
    assert all(request.headers['authorization'] == 'Bearer synthetic-a' for request in seen)


@pytest.mark.asyncio
async def test_timeout_does_not_retry_or_poison_next_lease(monkeypatch):
    constructed, _, closed = install_fake(monkeypatch)
    calls = 0
    async def once_slow(self, url, **kwargs):
        nonlocal calls
        calls += 1
        if calls == 1:
            await asyncio.sleep(.15)
        return httpx.Response(200, request=httpx.Request('POST', url), json={
            'choices': [{'message': {'content': '{"results":[{"index":1,"score":1}]}'}}]})
    monkeypatch.setattr(httpx.AsyncClient, 'post', once_slow)
    monkeypatch.setenv('RAG_RERANK_TIMEOUT_SECONDS', '.04')
    async with RerankService() as service:
        assert (await rerank(service)).fallback_reason == 'timeout_budget_exhausted'
        assert calls == 1 and not closed
        assert (await rerank(service)).provider == 'llm'
        assert calls == 2 and len(constructed) == 1
    assert closed == constructed


@pytest.mark.asyncio
async def test_ca_failure_does_not_create_client_or_leak_error(monkeypatch):
    constructed, posts, _ = install_fake(monkeypatch)
    def fail(**_):
        raise OSError('synthetic-private-path-and-key')
    monkeypatch.setattr(ssl, 'create_default_context', fail)
    async with RerankService() as service:
        result = await rerank(service)
        assert result.provider == 'none' and not constructed and not posts
        assert 'synthetic-private' not in str(result)


@pytest.mark.asyncio
async def test_loopback_reuses_connection_with_real_client_and_ca(monkeypatch, record_property):
    connections, requests = 0, 0
    workers, writers = set(), set()
    async def handle(reader, writer):
        nonlocal connections, requests
        connections += 1
        task = asyncio.current_task()
        workers.add(task)
        writers.add(writer)
        try:
            while True:
                header = await reader.readuntil(b'\r\n\r\n')
                length = next(int(line.split(b':', 1)[1]) for line in header.split(b'\r\n')
                              if line.lower().startswith(b'content-length:'))
                body = json.loads(await reader.readexactly(length))
                assert body['model'] == 'offline-model'
                requests += 1
                encoded = json.dumps({'choices': [{'message': {'content': '{"results":[{"index":1,"score":1}]}'}}]}).encode()
                writer.write(b'HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: '
                             + str(len(encoded)).encode() + b'\r\n\r\n' + encoded)
                await writer.drain()
        except asyncio.IncompleteReadError:
            pass
        finally:
            writer.close()
            await writer.wait_closed()
            writers.discard(writer)
            workers.discard(task)
    server = await asyncio.start_server(handle, '127.0.0.1', 0)
    port = server.sockets[0].getsockname()[1]
    async def loopback_only(self, request):
        assert request.url.host == '127.0.0.1' and request.url.port == port
        return await _REAL_TRANSPORT(self, request)
    monkeypatch.setattr(httpx.AsyncHTTPTransport, 'handle_async_request', loopback_only)
    monkeypatch.setenv('LLM_GATEWAY_URL', f'http://127.0.0.1:{port}/v1')
    ca_calls, context_security = [], []
    original_ssl = ssl.create_default_context
    def observed_context(**kwargs):
        context = original_ssl(**kwargs)
        ca_calls.append(1)
        context_security.append(context.verify_mode == ssl.CERT_REQUIRED and context.check_hostname)
        return context
    monkeypatch.setattr(ssl, 'create_default_context', observed_context)
    latencies = []
    try:
        async with RerankService() as service:
            for _ in range(3):
                result = await rerank(service)
                assert result.provider == 'llm' and not result.warning
                latencies.append(result.elapsed_ms)
        assert len(ca_calls) == connections == 1 and requests == 3
        assert all(context_security)
        record_property('loopback_cold_warm_ms', json.dumps(latencies))
        record_property('loopback_connections', connections)
        record_property('real_provider_calls', 0)
    finally:
        server.close()
        await server.wait_closed()
        for writer in tuple(writers):
            writer.close()
        if workers:
            await asyncio.wait_for(asyncio.gather(*tuple(workers)), 1)


@pytest.mark.asyncio
async def test_router_shutdown_closes_only_existing_service(monkeypatch):
    from types import SimpleNamespace
    from fastapi import FastAPI
    from server.rag import api

    constructed, _, closed = install_fake(monkeypatch)
    monkeypatch.setattr(api, '_rag_service', None)
    def no_creation():
        pytest.fail('shutdown must not initialize KB storage')
    monkeypatch.setattr(api, 'get_rag_service', no_creation)
    app = FastAPI()
    app.include_router(api.router)
    app.add_event_handler('shutdown', api.close_rag_rerank_clients)
    await app.router.shutdown()
    service = RerankService()
    await rerank(service)
    monkeypatch.setattr(api, '_rag_service', SimpleNamespace(reranker=service))
    await app.router.shutdown()
    assert closed == constructed and len(closed) == 1


@pytest.mark.asyncio
async def test_shutdown_pool_cleanup_follows_all_runtime_producers(monkeypatch):
    from server.rag import api

    # APIRouter is included before main's producer shutdown registration.
    assert api.close_rag_rerank_clients not in api.router.on_shutdown
    from server import main

    observed = []
    async def inspect_steps(steps):
        observed.extend(steps)
    monkeypatch.setattr(main, '_stop_runtime_service_steps', inspect_steps)
    monkeypatch.setattr(main, 'runtime_services_started', True)
    await main.shutdown_mcp_sessions()
    names = [name for name, _ in observed]
    assert names[-1] == 'rag_rerank'
    assert names.index('rag_rerank') > max(names.index(name) for name in ('pipeline', 'evaluation', 'strategy_tuner'))
    assert observed[-1][1] is api.close_rag_rerank_clients


@pytest.mark.asyncio
async def test_cancelled_close_still_drains_resource_without_reopening(monkeypatch):
    constructed, _, _ = install_fake(monkeypatch)
    service = RerankService()
    await rerank(service)
    entered, release = asyncio.Event(), asyncio.Event()
    original_close = httpx.AsyncClient.aclose
    async def slow_close(self):
        entered.set()
        await release.wait()
        await original_close(self)
    monkeypatch.setattr(httpx.AsyncClient, 'aclose', slow_close)
    task = asyncio.create_task(service.aclose())
    await asyncio.wait_for(entered.wait(), 1)
    try:
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
        assert (await rerank(service)).provider == 'none'
    finally:
        release.set()
        await service.aclose()
    assert len(constructed) == 1 and constructed[0].is_closed
    await asyncio.to_thread(lambda: asyncio.run(service.aclose()))


@pytest.mark.asyncio
async def test_cancelled_close_observes_late_cleanup_error(monkeypatch):
    import gc

    constructed, _, _ = install_fake(monkeypatch)
    service = RerankService()
    await rerank(service)
    entered, release, finished = asyncio.Event(), asyncio.Event(), asyncio.Event()
    original_close = httpx.AsyncClient.aclose
    loop = asyncio.get_running_loop()
    prior_handler = loop.get_exception_handler()
    unhandled = []
    loop.set_exception_handler(lambda _loop, context: unhandled.append(context))

    async def failed_close(self):
        entered.set()
        await release.wait()
        await original_close(self)
        finished.set()
        raise RuntimeError('SYNTHETIC_PRIVATE_CLEANUP_ERROR')

    monkeypatch.setattr(httpx.AsyncClient, 'aclose', failed_close)
    try:
        closing = asyncio.create_task(service.aclose())
        await asyncio.wait_for(entered.wait(), 1)
        closing.cancel()
        with pytest.raises(asyncio.CancelledError):
            await closing
        release.set()
        await asyncio.wait_for(finished.wait(), 1)
        for _ in range(10):
            await asyncio.sleep(0)
        gc.collect()
        assert unhandled == []
        assert len(constructed) == 1 and constructed[0].is_closed
        await service.aclose()
    finally:
        release.set()
        loop.set_exception_handler(prior_handler)


@pytest.mark.asyncio
async def test_default_ca_avoids_file_bio_and_reads_exact_httpx_bundle(monkeypatch):
    import certifi
    from pathlib import Path

    install_fake(monkeypatch)
    calls = []
    def observed_context(**kwargs):
        calls.append(kwargs)
        return ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    monkeypatch.setattr(ssl, 'create_default_context', observed_context)
    async with RerankService() as service:
        assert (await rerank(service)).provider == 'llm'
    assert calls == [{'cadata': Path(certifi.where()).read_text(encoding='ascii')}]


def _ca_identity(context):
    return (
        sorted(context.get_ca_certs(binary_form=True)), context.cert_store_stats(),
        context.verify_mode, context.check_hostname, context.verify_flags,
        context.minimum_version, context.maximum_version, context.options, context.get_ciphers(),
    )


def test_default_ca_trust_and_security_equal_unmodified_httpx():
    from server.rag.rerank_http import _create_ssl_context

    assert _ca_identity(_create_ssl_context()) == _ca_identity(httpx.create_ssl_context())


@pytest.mark.parametrize('configured', ['file', 'dir', 'both'])
def test_custom_ca_locations_still_use_unmodified_httpx(monkeypatch, configured):
    from server.rag.rerank_http import _create_ssl_context
    import certifi

    expected = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    calls = []
    def factory(**kwargs):
        calls.append(kwargs)
        return expected
    monkeypatch.setattr(httpx, 'create_ssl_context', factory)
    monkeypatch.setattr(certifi, 'where', lambda: pytest.fail('custom trust must not read certifi'))
    if configured in ('file', 'both'):
        monkeypatch.setenv('SSL_CERT_FILE', 'synthetic-custom-file.pem')
    if configured in ('dir', 'both'):
        monkeypatch.setenv('SSL_CERT_DIR', 'synthetic-custom-dir')
    assert _create_ssl_context() is expected
    assert calls == [{'verify': True, 'trust_env': True}]


@pytest.mark.parametrize('contents', [b'', b' \r\n', b'not a certificate', b'\xff'])
@pytest.mark.asyncio
async def test_bad_default_ca_never_falls_back_to_system_trust(monkeypatch, tmp_path, contents):
    import certifi

    bundle = tmp_path / 'invalid-ca.pem'
    bundle.write_bytes(contents)
    monkeypatch.setattr(certifi, 'where', lambda: str(bundle))
    monkeypatch.setattr(ssl.SSLContext, 'load_default_certs', lambda *_: pytest.fail('implicit system trust'))
    created = []
    monkeypatch.setattr(httpx.AsyncClient, '__init__', lambda *_a, **_kw: created.append(1))
    async with RerankService() as service:
        result = await rerank(service)
    assert result.provider == 'none' and result.warning and not created
    assert str(tmp_path) not in str(result)


def test_missing_default_ca_is_not_replaced_by_other_trust(monkeypatch, tmp_path):
    import certifi
    from server.rag.rerank_http import _create_ssl_context

    monkeypatch.setattr(certifi, 'where', lambda: str(tmp_path / 'missing-ca.pem'))
    with pytest.raises(FileNotFoundError):
        _create_ssl_context()


@pytest.fixture
def synthetic_tls_chain(tmp_path):
    from datetime import datetime, timedelta, timezone
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import rsa
    from cryptography.x509.oid import ExtendedKeyUsageOID, NameOID

    now = datetime.now(timezone.utc)
    ca_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    leaf_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    ca_name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, 'Synthetic RAG Test CA')])
    def builder(subject, public_key, ca):
        return (x509.CertificateBuilder().subject_name(subject).issuer_name(ca_name)
                .public_key(public_key).serial_number(x509.random_serial_number())
                .not_valid_before(now - timedelta(days=1)).not_valid_after(now + timedelta(days=1))
                .add_extension(x509.BasicConstraints(ca=ca, path_length=None), critical=True)
                .add_extension(x509.SubjectKeyIdentifier.from_public_key(public_key), critical=False)
                .add_extension(x509.AuthorityKeyIdentifier.from_issuer_public_key(ca_key.public_key()), critical=False)
                .add_extension(x509.KeyUsage(digital_signature=True, content_commitment=False,
                    key_encipherment=not ca, data_encipherment=False, key_agreement=False,
                    key_cert_sign=ca, crl_sign=ca, encipher_only=None, decipher_only=None), critical=True))
    root = builder(ca_name, ca_key.public_key(), True).sign(ca_key, hashes.SHA256())
    leaf_name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, 'offline.test')])
    leaf = (builder(leaf_name, leaf_key.public_key(), False)
            .add_extension(x509.SubjectAlternativeName([x509.DNSName('offline.test')]), critical=False)
            .add_extension(x509.ExtendedKeyUsage([ExtendedKeyUsageOID.SERVER_AUTH]), critical=False)
            .sign(ca_key, hashes.SHA256()))
    ca_path, leaf_path, key_path = (tmp_path / name for name in ('ca.pem', 'leaf.pem', 'leaf-key.pem'))
    ca_path.write_bytes(root.public_bytes(serialization.Encoding.PEM))
    leaf_path.write_bytes(leaf.public_bytes(serialization.Encoding.PEM))
    key_path.write_bytes(leaf_key.private_bytes(serialization.Encoding.PEM,
                        serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))
    server = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    server.load_cert_chain(str(leaf_path), str(key_path))
    return ca_path, server


def _memory_tls_handshake(client_context, server_context, hostname):
    client_in, client_out, server_in, server_out = [ssl.MemoryBIO() for _ in range(4)]
    client = client_context.wrap_bio(client_in, client_out, server_hostname=hostname)
    server = server_context.wrap_bio(server_in, server_out, server_side=True)
    complete = [False, False]
    for _ in range(20):
        for index, endpoint in enumerate((client, server)):
            if not complete[index]:
                try:
                    endpoint.do_handshake()
                    complete[index] = True
                except ssl.SSLWantReadError:
                    pass
        for outgoing, incoming in ((client_out, server_in), (server_out, client_in)):
            if outgoing.pending:
                incoming.write(outgoing.read())
        if all(complete):
            return
    pytest.fail('bounded in-memory handshake did not complete')


@pytest.mark.parametrize('case', ['trusted', 'wrong_hostname', 'untrusted'])
def test_default_ca_real_tls_memory_handshake_preserves_rejections(monkeypatch, synthetic_tls_chain, case):
    import certifi
    from server.rag.rerank_http import _create_ssl_context

    ca_path, server_context = synthetic_tls_chain
    if case != 'untrusted':
        monkeypatch.setattr(certifi, 'where', lambda: str(ca_path))
    context = _create_ssl_context()
    hostname = 'wrong.offline.test' if case == 'wrong_hostname' else 'offline.test'
    if case == 'trusted':
        _memory_tls_handshake(context, server_context, hostname)
    else:
        with pytest.raises(ssl.SSLCertVerificationError):
            _memory_tls_handshake(context, server_context, hostname)
