"""Bounded, loop-owned HTTP resources for Legacy RAG rerank only."""
from __future__ import annotations

import asyncio
from collections import OrderedDict
from contextlib import asynccontextmanager
from dataclasses import dataclass
import hashlib
from http.cookiejar import CookieJar, DefaultCookiePolicy
import json
import os
from pathlib import Path
import ssl
from typing import AsyncIterator

import certifi
import httpx


_CLIENT_ENV = (
    "SSL_CERT_FILE", "SSL_CERT_DIR", "SSLKEYLOGFILE",
    "HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY",
    "http_proxy", "https_proxy", "all_proxy", "no_proxy",
)


class _NoResponseCookies(DefaultCookiePolicy):
    # Fresh clients never forwarded a previous rerank's Set-Cookie value.
    def set_ok(self, cookie, request) -> bool:
        return False

    def return_ok(self, cookie, request) -> bool:
        return False


def _environment_identity() -> str:
    return hashlib.sha256(json.dumps(
        [os.environ.get(name, "") for name in _CLIENT_ENV],
        ensure_ascii=True, separators=(",", ":"),
    ).encode()).hexdigest()


def _create_ssl_context() -> ssl.SSLContext:
    if os.environ.get("SSL_CERT_FILE") or os.environ.get("SSL_CERT_DIR"):
        # Preserve HTTPX's custom CA/CRL and lazy directory-loading semantics.
        return httpx.create_ssl_context(verify=True, trust_env=True)
    # The same default bundle and TLS policy, without OpenSSL's costly file BIO
    # on Windows. No global cache, trust-store substitution, or network warm-up.
    cadata = Path(certifi.where()).read_text(encoding="ascii")
    if not cadata.strip():
        # An empty cadata value would silently select system roots instead.
        raise ssl.SSLError("rerank_ca_bundle_empty")
    return ssl.create_default_context(cadata=cadata)


@dataclass
class _Entry:
    client: httpx.AsyncClient
    users: int = 0


class RerankHttpClients:
    """A service owns this pool and must close it on its owning event loop.

    Identities contain no raw credentials. No provider calls or HTTP clients
    are created in worker threads: only local SSL-context preparation is.
    """

    MAX_CLIENTS = 4

    def __init__(self) -> None:
        self._loop: asyncio.AbstractEventLoop | None = None
        self._lock = asyncio.Lock()
        self._idle = asyncio.Event()
        self._idle.set()
        self._entries: OrderedDict[str, _Entry] = OrderedDict()
        self._closing: set[asyncio.Task[None]] = set()
        self._closed = False

    def _bind_loop(self) -> None:
        loop = asyncio.get_running_loop()
        if self._loop is not None and self._loop is not loop:
            raise RuntimeError("rerank_http_event_loop_mismatch")
        self._loop = loop

    async def _close_client(self, client: httpx.AsyncClient) -> None:
        task = asyncio.create_task(client.aclose())
        self._closing.add(task)

        def finished(done: asyncio.Task[None]) -> None:
            self._closing.discard(done)
            # Observe a deferred cleanup error even if its caller was cancelled.
            if not done.cancelled():
                done.exception()

        task.add_done_callback(finished)
        await asyncio.shield(task)

    @asynccontextmanager
    async def lease(
        self, *, target: str, url: str, credential: str,
        model: str, timeout: httpx.Timeout,
    ) -> AsyncIterator[httpx.AsyncClient]:
        self._bind_loop()
        if self._closed:
            raise RuntimeError("rerank_http_closed")
        environment = _environment_identity()
        identity = hashlib.sha256(json.dumps(
            [target, url, credential, model, timeout.as_dict(), environment],
            sort_keys=True, separators=(",", ":"),
        ).encode()).hexdigest()
        async with self._lock:
            if self._closed:
                raise RuntimeError("rerank_http_closed")
            entry = self._entries.get(identity)
            if entry is None:
                if len(self._entries) >= self.MAX_CLIENTS:
                    idle = next((key for key, item in self._entries.items() if item.users == 0), None)
                    if idle is None:
                        raise RuntimeError("rerank_http_capacity_exhausted")
                    await self._close_client(self._entries.pop(idle).client)
                # A cancelled await cannot reach client construction or dispatch.
                # The worker may finish loading public CA material, but owns no sockets.
                context = await asyncio.to_thread(_create_ssl_context)
                if self._closed or environment != _environment_identity():
                    raise RuntimeError("rerank_http_configuration_changed")
                client = httpx.AsyncClient(
                    verify=context, timeout=timeout, follow_redirects=False,
                    cookies=CookieJar(policy=_NoResponseCookies()),
                )
                entry = _Entry(client)
                self._entries[identity] = entry
            self._entries.move_to_end(identity)
            entry.users += 1
            self._idle.clear()
        try:
            yield entry.client
        finally:
            entry.users -= 1
            if not any(item.users for item in self._entries.values()):
                self._idle.set()

    async def aclose(self) -> None:
        if self._closed and not self._entries and not self._closing:
            return
        self._bind_loop()
        # Reject new leases before waiting for already-borrowed clients to drain.
        self._closed = True
        async with self._lock:
            await self._idle.wait()
            entries = list(self._entries.values())
            self._entries.clear()
            tasks = [asyncio.create_task(self._close_client(entry.client)) for entry in entries]
            if tasks or self._closing:
                closing = asyncio.gather(*tasks, *tuple(self._closing))
                # shield preserves cleanup, but not observation of a late error.
                closing.add_done_callback(
                    lambda done: done.exception() if not done.cancelled() else None
                )
                await asyncio.shield(closing)
