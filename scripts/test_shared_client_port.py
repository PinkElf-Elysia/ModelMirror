"""Offline regression tests. Do not create containers or bind the shared port."""
import io
import json
import unittest
from contextlib import redirect_stderr, redirect_stdout
from unittest.mock import MagicMock, patch

from scripts import check_shared_client_port as gate


MAPPING = {"host_ip": "127.0.0.1", "published": "5173", "target": 80, "protocol": "tcp"}
CID = "a" * 64
LISTENER = "TCP 127.0.0.1:5173 0.0.0.0:0 LISTENING 42\n"
ACCEPTED = "TCP 127.0.0.1:5173 127.0.0.1:60001 ESTABLISHED 42\n"


def compose(*ports):
    return {"client": {"container_name": gate.CLIENT, "ports": list(ports)}}


def container(*, state="running", declared=gate.BINDING, current=gate.BINDING, auto=False, name=gate.CLIENT):
    return json.dumps([CID, "/" + name, state, "start", "bridge", auto, declared, current])


class ConfigTests(unittest.TestCase):
    def test_default_and_overlay_order(self):
        merged = json.dumps({"services": compose(MAPPING)})
        with patch.object(gate, "output", return_value=merged) as run:
            self.assertEqual(gate.publish_value(["base", "overlay"], ["office"]), "127.0.0.1:5173:80")
            run.assert_called_once_with("docker", "compose", "-p", "modelmirror", "-f", "base",
                                        "-f", "overlay", "--profile", "office",
                                        "config", "--format", "json", "--no-env-resolution")

    def test_reject_missing_host_wildcard_ipv6_wrong_target_or_extra_mapping(self):
        old = {k: v for k, v in MAPPING.items() if k != "host_ip"}
        unsafe = [compose(), compose(old), compose(MAPPING, old), compose(MAPPING, MAPPING)]
        for change in ({"host_ip": "0.0.0.0"}, {"host_ip": "::1"}, {"host_ip": "127.0.0.2"},
                       {"protocol": "udp"}, {"published": "5174"}, {"target": 5173}):
            unsafe.append(compose(MAPPING | change))
        for services in unsafe:
            with self.subTest(services=services), self.assertRaises(gate.CheckError):
                gate.check_compose(services)

    def test_another_service_claims_5173(self):
        services = compose(MAPPING)
        for published in ("5173", "5170-5173", "5173-5178", "5170-5180"):
            services["other"] = {"ports": [MAPPING | {"published": published}]}
            with self.subTest(published=published), self.assertRaises(gate.CheckError):
                gate.check_compose(services)
        services["other"] = {"ports": [MAPPING | {"published": "5180"}, MAPPING | {"protocol": "udp"}]}
        self.assertEqual(gate.check_compose(services), "127.0.0.1:5173:80")

    def test_missing_or_broken_evidence_cannot_print_a_binding_or_secrets(self):
        invalid = gate.subprocess.CompletedProcess(["docker"], 0, stdout=b"private-value")
        for outcome in (invalid, OSError("private-value"), gate.subprocess.TimeoutExpired("private-value", 3)):
            out, err = io.StringIO(), io.StringIO()
            with patch.object(gate.subprocess, "run", side_effect=[outcome]), redirect_stdout(out), redirect_stderr(err):
                self.assertEqual(gate.main(["config"]), 1)
            self.assertEqual(out.getvalue(), "")
            self.assertNotIn("private-value", err.getvalue())


class IdentityTests(unittest.TestCase):
    def test_candidate_needs_full_id_and_unstarted_container(self):
        with patch.object(gate, "output", return_value=container(state="created", current={}, name="staged")) as run:
            self.assertEqual(gate.inspect_client(CID, candidate=True)[0], CID)
            self.assertEqual(run.call_args.args[-1], CID)
            for bad in (None, CID[:12], "b" * 64):
                with self.subTest(bad=bad), self.assertRaises(gate.CheckError):
                    gate.inspect_client(bad, candidate=True)
        with patch.object(gate, "output", return_value=container()), self.assertRaises(gate.CheckError):
            gate.inspect_client(CID, candidate=True)

    def test_unsafe_unstarted_candidate_is_not_accepted(self):
        wildcard = {"80/tcp": [{"HostIp": "", "HostPort": "5173"}]}
        declared = container(state="created", current=None, declared=wildcard)
        with patch.object(gate, "output", return_value=declared), self.assertRaises(gate.CheckError):
            gate.inspect_client(CID, candidate=True)

    def test_runtime_and_declared_ports_must_both_match(self):
        any_host = {"80/tcp": [{"HostIp": "0.0.0.0", "HostPort": "5173"}]}
        with patch.object(gate, "output", return_value=container()):
            self.assertEqual(gate.inspect_client(CID), (CID, "start"))
        for bad in (container(name="other"), container(state="exited"), container(auto=True),
                    container(declared=any_host), container(current=any_host), container(current={})):
            with patch.object(gate, "output", return_value=bad), self.assertRaises(gate.CheckError):
                gate.inspect_client(CID)

    def test_listener_and_each_accepted_socket_have_the_same_pid(self):
        second = ACCEPTED.replace("60001", "60002")
        table = LISTENER + ACCEPTED + second + "TCP 127.0.0.1:60002 127.0.0.1:5173 ESTABLISHED 55\n"
        clients = {"127.0.0.1:60001", "127.0.0.1:60002"}
        self.assertEqual(gate.parse_connections(table, clients), "42")
        for rows in (LISTENER, LISTENER + ACCEPTED, table + ACCEPTED, table.replace("ESTABLISHED 42", "ESTABLISHED 99")):
            with self.assertRaises(gate.CheckError):
                gate.parse_connections(rows, clients)

    def test_reject_second_listener_including_ipv6_and_same_pid(self):
        ipv6 = "TCP [::]:5173 [::]:0 LISTENING 42\n"
        for rows in ("", ipv6, LISTENER + ipv6, LISTENER + LISTENER, LISTENER.replace("127.0.0.1", "0.0.0.0"),
                     LISTENER + LISTENER.replace("42", "55"), LISTENER.replace("42", "0")):
            with self.subTest(rows=rows), self.assertRaises(gate.CheckError):
                gate.parse_connections(rows, set())

    def test_tasklist_must_confirm_docker_desktop(self):
        with patch.object(gate, "output", side_effect=[LISTENER, '"com.docker.backend.exe","42","Services"']):
            self.assertEqual(gate.windows_owner(), "42")
        for task in ("", '"wslrelay.exe","42"', '"com.docker.backend.exe","99"'):
            with patch.object(gate, "output", side_effect=[LISTENER, task]), self.assertRaises(gate.CheckError):
                gate.windows_owner()


class ProbeTests(unittest.TestCase):
    def test_pid_mismatch_closes_connection_before_sending_any_bytes(self):
        with patch.object(gate.http.client, "HTTPConnection") as client, patch.object(gate, "windows_owner", return_value="8"):
            with self.assertRaises(gate.CheckError):
                gate.probe_batch("42", 1)
            client.return_value.request.assert_not_called()
            client.return_value.close.assert_called_once()

    def test_no_claim_of_owner_verification_on_other_platforms(self):
        with patch.object(gate.sys, "platform", "linux"), patch.object(gate, "output") as run:
            with self.assertRaises(gate.CheckError):
                gate.check_live()
            run.assert_not_called()

    def test_static_entry_only_no_redirect_or_retry(self):
        for status, body in ((302, b""), (200, b"wrong"), (200, b'<div id="root">')):
            conn = MagicMock()
            response = conn.getresponse.return_value.__enter__.return_value
            response.status = status
            response.headers.get_content_type.return_value = "text/html"
            response.read.return_value = body
            if status == 200 and b"root" in body:
                self.assertEqual(gate.read_index(conn), gate.hashlib.sha256(body).digest())
            else:
                with self.assertRaises(gate.CheckError):
                    gate.read_index(conn)
            conn.request.assert_called_once_with("GET", "/", headers={"Connection": "close"})

    @patch.object(gate.sys, "platform", "win32")
    @patch.object(gate, "windows_owner", return_value="42")
    @patch.object(gate, "inspect_client", return_value=(CID, "start"))
    @patch.object(gate.time, "sleep")
    @patch.object(gate, "probe_batch", return_value=[b"ok"] * 5)
    def test_soak_and_interruption(self, probe, sleep, inspect, owner):
        with redirect_stderr(io.StringIO()):
            gate.check_live(CID, soak=True)
            self.assertEqual([c.args for c in probe.call_args_list], [("42", 5)] * 22)
            self.assertGreaterEqual(gate.SOAK_SECONDS[-1], 600)
            probe.reset_mock()
            probe.side_effect = TimeoutError()
            with self.assertRaises(TimeoutError):
                gate.check_live(CID, soak=True)
            probe.assert_called_once_with("42", 5)

    @patch.object(gate.sys, "platform", "win32")
    @patch.object(gate, "probe_batch", return_value=[b"ok"])
    @patch.object(gate, "windows_owner", return_value="42")
    def test_restart_during_check_fails_even_if_pid_and_id_match(self, owner, probe):
        with patch.object(gate, "inspect_client", side_effect=[(CID, "start"), (CID, "restart")]):
            with self.assertRaises(gate.CheckError):
                gate.check_live(CID)
