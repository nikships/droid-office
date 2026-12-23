"""Functional protocol check only. No app workload or performance sampling."""

import http.server
import json
import os
import pty
import select
import subprocess
import tempfile
import threading
import time
import urllib.parse
from pathlib import Path

events = []


class Handler(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        path = urllib.parse.urlsplit(self.path)
        query = urllib.parse.parse_qs(path.query)
        assert query["worker"] == ["abcdef012345"] and query["v"] == ["2"]
        assert path.path == "/hooks/droid"
        assert self.headers["Authorization"] == "Bearer local-test"
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        assert query["event"] == [body["hook_event_name"]]
        events.append(body)
        self.send_response(200)
        self.end_headers()

    def log_message(self, *args):
        pass


worker = Path(__file__).resolve().with_name("worker.py")
with tempfile.TemporaryDirectory() as tmp, http.server.HTTPServer(("127.0.0.1", 0), Handler) as server:
    threading.Thread(target=server.serve_forever, daemon=True).start()
    env = {
        "HOME": tmp,
        "PATH": os.environ["PATH"],
        "DROID_OFFICE_WORKER_ID": "abcdef012345",
        "DROID_OFFICE_HOOK_URL": "http://127.0.0.1:%d" % server.server_port,
        "DROID_OFFICE_HOOK_TOKEN": "local-test",
    }
    ids = json.loads(subprocess.check_output([worker, "--seed", tmp], env=env))
    assert len(ids) == len(set(ids)) == 6
    master, slave = pty.openpty()
    child = subprocess.Popen(
        [worker, "--settings", "fixture", "--auto", "high", "--cwd", tmp, "--resume", ids[0]],
        stdin=slave,
        stdout=slave,
        stderr=slave,
        cwd=tmp,
        env=env,
    )
    os.close(slave)

    def read_until(marker):
        buf = b""
        while marker not in buf:
            assert select.select([master], [], [], 5)[0], buf
            buf += os.read(master, 8192)
        return buf

    try:
        assert read_until(b"OFFICE_READY\r\n") == b"OFFICE_READY\r\n"
        os.write(master, b"OFFICE_START 11 %d\r" % (int(time.time() * 1000) + 100))
        output = read_until(b"OFFICE_DATA 00000001 ")
        os.write(master, b"OFFICE_PING a-123\r")
        output += read_until(b"OFFICE_DONE 11\r\n")
        records = output.splitlines(keepends=True)
        assert records.pop() == b"OFFICE_DONE 11\r\n"
        records.remove(b"OFFICE_PONG a-123\r\n")
        assert len(records) == 11
        for i, record in enumerate(records, 1):
            assert record.startswith(b"OFFICE_DATA %08d " % i) and len(record) == 1024
        assert [e["hook_event_name"] for e in events] == ["SessionStart", "UserPromptSubmit", "Stop"]
        transcript = Path(events[0]["transcript_path"])
        assert "OFFICE_THREAD 00000010" in transcript.read_text()
        os.write(master, b"OFFICE_EXIT\r")
        assert child.wait(timeout=3) == 0
        print(
            "PASS: six isolated session seeds, one real PTY, three mock hooks, eleven 1024-byte records, ping and transcript."
        )
    finally:
        if child.poll() is None:
            child.kill()
            child.wait()
        os.close(master)
        server.shutdown()
