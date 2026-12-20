"""Read-only gates for the shared ModelMirror frontend. Never starts containers.

config prints a single validated --publish value, also usable by staged releases.
candidate checks an explicitly named, unstarted replacement by immutable ID.
live checks the active container and the Windows end of real loopback connections.
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import http.client
import json
import re
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack

CLIENT = "modelmirror-client"
HOST, PORT = "127.0.0.1", 5173
BINDING = {"80/tcp": [{"HostIp": HOST, "HostPort": str(PORT)}]}
DOCKER_PROCESS = "com.docker.backend.exe"
SOAK_SECONDS = (*range(0, 161, 20), *range(270, 391, 20), *range(500, 601, 20))


class CheckError(Exception):
    """Only non-sensitive diagnostic text goes to the operator."""


def check(ok, message):
    if not ok:
        raise CheckError(message)


def output(*argv):
    # Do not print Compose interpolation, inspect data or command stderr.
    try:
        result = subprocess.run(argv, capture_output=True, timeout=30, check=True)
    except (OSError, subprocess.SubprocessError) as exc:
        raise CheckError(f"{argv[0]} failed ({type(exc).__name__})") from None
    return result.stdout.decode("utf-8", errors="replace")


def check_compose(services):
    client = services.get("client", {})
    check(client.get("container_name") == CLIENT and client.get("network_mode") != "host",
          "Expected the shared client service with a published port")
    ports = client.get("ports", [])
    check(isinstance(ports, list) and len(ports) == 1 and isinstance(ports[0], dict),
          "client needs exactly one resolved port mapping")
    p = ports[0]
    check(p.get("host_ip") == HOST and str(p.get("published")) == str(PORT)
          and p.get("target") == 80 and p.get("protocol") == "tcp",
          "Expected only 127.0.0.1:5173:80/tcp on client")
    for name, service in services.items():
        if name == "client":
            continue
        for port in service.get("ports", []):
            if port.get("protocol") != "tcp" or "published" not in port:
                continue
            bounds = str(port["published"]).split("-")
            check(1 <= len(bounds) <= 2 and all(n.isdecimal() for n in bounds),
                  "Unrecognised published port range")
            check(not int(bounds[0]) <= PORT <= int(bounds[-1]),
                  "Another Compose service publishes TCP 5173")
    return f"{HOST}:{PORT}:80"


def publish_value(files, profiles):
    args = ["docker", "compose", "-p", "modelmirror"]
    for path in files:
        args.extend(["-f", path])
    for profile in profiles:
        args.extend(["--profile", profile])
    raw = output(*args, "config", "--format", "json", "--no-env-resolution")
    return check_compose(json.loads(raw)["services"])


def inspect_client(expected_id=None, *, candidate=False):
    if expected_id is not None:
        check(re.fullmatch("[0-9a-f]{64}", expected_id), "Provide a full container ID")
    check(not candidate or expected_id, "Missing candidate ID")
    # The active name must resolve to this ID after the rename. Do not assume a
    # Compose project label: the shared release can also use docker create.
    fields = ("Id", "Name", "State.Status", "State.StartedAt", "HostConfig.NetworkMode",
              "HostConfig.PublishAllPorts", "HostConfig.PortBindings", "NetworkSettings.Ports")
    template = "[" + ",".join("{{json ." + key + "}}" for key in fields) + "]"
    raw = output("docker", "container", "inspect", "--format", template, expected_id if candidate else CLIENT)
    cid, name, state, started, network, auto, declared, current = json.loads(raw)
    check(re.fullmatch("[0-9a-f]{64}", cid) and (expected_id is None or cid == expected_id),
          "Unexpected container ID")
    check(network != "host" and auto is False and declared == BINDING,
          "Unsafe container publish configuration")
    if candidate:
        check(state == "created" and current in (None, {}), "Candidate must still be unstarted")
    else:
        check(name == "/" + CLIENT and state == "running" and current == BINDING,
              "Active client or runtime mapping does not match")
    return cid, started


def parse_connections(text, local_ports):
    # A LISTEN row has no remote port. Use the endpoints, not translated
    # state names. Count IPv6 and wildcard listeners, even under the same PID.
    listen, accepted = [], {}
    for line in text.splitlines():
        row = line.split()
        if len(row) < 2 or row[0] != "TCP" or not row[1].endswith(f":{PORT}"):
            continue
        check(len(row) == 5 and row[4].isdecimal(), "Cannot identify TCP 5173 owner")
        _, local, remote, _, pid = row
        if remote.endswith(":0"):
            listen.append((local, pid))
        elif local == f"{HOST}:{PORT}" and remote in local_ports:
            check(remote not in accepted, "Ambiguous accepted connection")
            accepted[remote] = pid
    check(len(listen) == 1 and listen[0][0] == f"{HOST}:{PORT}" and int(listen[0][1]) > 0,
          "Expected a single IPv4 loopback listener on 5173; check Docker and WSL")
    pid = listen[0][1]
    check(accepted == dict.fromkeys(local_ports, pid),
          "Accepted connection missing or owned by a different process")
    return pid


def windows_owner(connections=()):
    endpoints = {f"{HOST}:{conn.sock.getsockname()[1]}" for conn in connections}
    pid = parse_connections(output("netstat.exe", "-ano"), endpoints)
    rows = list(csv.reader(output("tasklist.exe", "/FO", "CSV", "/NH",
                                  "/FI", f"PID eq {pid}").splitlines()))
    check(len(rows) == 1 and len(rows[0]) >= 2 and rows[0][1] == pid
          and rows[0][0].casefold() == DOCKER_PROCESS,
          f"Listener PID {pid} is not Docker Desktop's backend")
    return pid


def read_index(conn):
    # Fixed public static entry, no API, redirects, cookie, proxy or retry.
    conn.request("GET", "/", headers={"Connection": "close"})
    with conn.getresponse() as response:
        check(response.status == 200 and response.headers.get_content_type() == "text/html",
              "Unexpected frontend response")
        body = response.read(1_048_577)
        check(len(body) <= 1_048_576 and b'id="root"' in body, "Invalid frontend HTML")
    return hashlib.sha256(body).digest()


def probe_batch(pid, count):
    with ExitStack() as stack:
        connections = []
        for _ in range(count):
            conn = http.client.HTTPConnection(HOST, PORT, timeout=6)
            stack.callback(conn.close)
            conn.connect()
            connections.append(conn)
        # Keep the sockets open until the server-side PIDs have been matched.
        check(windows_owner(connections) == pid, "Listener changed during check")
        with ThreadPoolExecutor(max_workers=count) as pool:
            return list(pool.map(read_index, connections))


def check_live(expected_id=None, *, soak=False):
    check(sys.platform == "win32", "The live port owner check requires the Windows Docker Desktop host")
    identity = inspect_client(expected_id)
    pid = windows_owner()
    pages = set()
    schedule, width = (SOAK_SECONDS, 5) if soak else ((0,), 1)
    start = time.monotonic()
    for offset in schedule:
        time.sleep(max(0, start + offset - time.monotonic()))
        pages.update(probe_batch(pid, width))
        check(len(pages) == 1, "Frontend HTML changed during verification")
        if soak:
            print(f"{time.monotonic() - start:.1f}s PID {pid}, {width} GET OK", file=sys.stderr, flush=True)
    check(windows_owner() == pid and inspect_client(expected_id) == identity,
          "Listener or container changed during verification")
    return f"{CLIENT} {identity[0][:12]} {HOST}:{PORT} {DOCKER_PROCESS} PID {pid}, {len(schedule)} x {width} GET OK"


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="mode", required=True)
    cfg = sub.add_parser("config", help="verify merged Compose ports and print the --publish value")
    cfg.add_argument("-f", "--file", action="append", default=[])
    cfg.add_argument("--profile", action="append", default=[])
    sub.add_parser("candidate", help="check an unstarted container").add_argument("container_id")
    live = sub.add_parser("live", help="verify Windows listener, accepted connections and static HTTP")
    live.add_argument("--expected-id")
    live.add_argument("--soak", action="store_true", help="22 batches over at least ten minutes")
    args = parser.parse_args(argv)
    try:
        if args.mode == "config":
            print(publish_value(args.file, args.profile))
        elif args.mode == "candidate":
            inspect_client(args.container_id, candidate=True)
            print("Candidate port mapping OK")
        else:
            print(check_live(args.expected_id, soak=args.soak))
        return 0
    except CheckError as exc:
        print(f"5173 check failed: {exc}", file=sys.stderr)
    except (OSError, http.client.HTTPException, ValueError, KeyError, TypeError, AttributeError) as exc:
        print(f"5173 check failed: {type(exc).__name__}", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
