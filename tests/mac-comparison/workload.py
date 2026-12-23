"""Exercise the office WebSocket, six PTYs and the live Thread protocol."""

from __future__ import annotations

import json
import re
import subprocess
import sys
import time
from collections import defaultdict
from pathlib import Path

import worker
from websockets.exceptions import InvalidHandshake
from websockets.sync.client import connect

FIXTURE = Path(__file__).resolve().with_name("worker.py")
CLOCK = time.monotonic
DATA = re.compile(rb"OFFICE_DATA ([0-9]{8}) ")
THREAD = re.compile(r"OFFICE_THREAD ([0-9]{8})")
PONG = re.compile(rb"OFFICE_PONG ([a-z0-9_-]+)")


def seed(project, env):
    return json.loads(
        subprocess.check_output([sys.executable, str(FIXTURE), "--seed", str(project)], env=env, text=True)
    )


def ready(proc, port, project, timeout=60):
    deadline = CLOCK() + timeout
    while CLOCK() < deadline:
        if proc.poll() is not None:
            raise RuntimeError(f"App exited before welcome ({proc.returncode})")
        try:
            client = Bench(port)
        except (OSError, TimeoutError, InvalidHandshake):
            time.sleep(0.05)
            continue
        welcome = client.wait(lambda: client.welcome)
        floors = welcome["floors"]
        floor = next((f for f in floors if Path(f.get("dir") or ".").resolve() == project), None)
        if not floor:
            client.ws.close()
            raise RuntimeError("Benchmark checkout missing from welcome")
        if not welcome.get("localOwner"):
            raise RuntimeError("Observer must be local")
        if welcome["floor"] != floor["id"]:
            client.send("floor.go", floor=floor["id"])
            client.wait(lambda: client.floor == floor["id"])
        return client
    raise TimeoutError("App never opened its office port")


class Bench:
    def __init__(self, port):
        self.ws = connect(
            f"ws://127.0.0.1:{port}/ws?client=dashboard&name=Observer",
            origin=f"http://127.0.0.1:{port}",
            compression=None,
            open_timeout=5,
            close_timeout=2,
            max_size=64 << 20,
            proxy=None,
        )
        self.welcome = self.floor = None
        self.workers = []
        self.replies = {}
        self.buffers = defaultdict(bytes)
        self.snapshot = {}
        self.record_times = defaultdict(list)
        self.data_bytes = 0
        self.thread = defaultdict(set)
        self.thread_arrivals = defaultdict(list)
        self.warnings = []
        self.pending = {}
        self.pings = []
        self.done = {}
        self.start = 0

    def send(self, t, **fields):
        self.ws.send(json.dumps(dict(t=t, **fields), separators=(",", ":")))

    def line(self, wid, data):
        self.send("term.input", workerId=wid, data=data + "\r")

    def ping(self, seq):
        for n, wid in enumerate(self.workers):
            key = f"{n}-{seq}"
            self.pending[key] = (wid, CLOCK())
            self.line(wid, "OFFICE_PING " + key)

    def accept(self, wid, data, now):
        buf = self.buffers[wid] + data.encode()
        lines = buf.split(b"\n")
        self.buffers[wid] = lines.pop()
        for line in lines:
            line = line.lstrip(b"\r")
            m = DATA.search(line)
            if m:
                seq = int(m[1])
                if line[m.start() :] + b"\n" != worker.data(seq):
                    raise RuntimeError(f"Worker {wid} corrupt data at record {seq}")
                if len(self.record_times[wid]) + 1 != seq:
                    raise RuntimeError("Duplicate or missing PTY records")
                self.record_times[wid].append((now - self.start) * 1000)
                self.data_bytes += 1024
            elif m := PONG.search(line):
                key = m[1].decode()
                if key not in self.pending:
                    continue
                expected, sent = self.pending.pop(key)
                if expected != wid:
                    raise RuntimeError("Crossed worker streams")
                self.pings.append({"worker": wid, "probe": key, "ms": (now - sent) * 1000})
            elif b"OFFICE_DONE " in line:
                self.done[wid] = now
            elif b"OFFICE_INVALID" in line:
                raise RuntimeError(f"Invalid command on {wid}")

    def event(self, timeout):
        try:
            raw = self.ws.recv(timeout=max(0, timeout))
        except TimeoutError:
            return
        now = CLOCK()
        msg = json.loads(raw)
        t, wid = msg["t"], msg.get("workerId")
        if t == "welcome":
            self.welcome = msg
            self.floor = msg["floor"]
        elif t == "floor.enter":
            self.floor = msg["floor"]
        elif t == "action.result":
            self.replies[msg["requestId"]] = msg
        elif t == "term.data":
            self.accept(wid, msg["data"], now)
        elif t == "term.snapshot":
            self.snapshot[wid] = {
                "at": now,
                "bytes": len(msg["data"].encode()),
                "format": msg.get("format"),
                "cols": msg["cols"],
                "rows": msg["rows"],
            }
        elif t in ("thread.snapshot", "thread.delta"):
            for e in msg.get("entries", msg.get("addedEntries", [])):
                for mark in THREAD.findall(e.get("text", "")):
                    if mark not in self.thread[wid]:
                        self.thread[wid].add(mark)
                        self.thread_arrivals[wid].append([mark, (now - self.start) * 1000])
        elif t == "toast" and msg["level"] == "warn":
            self.warnings.append(msg["text"][:180])

    def wait(self, condition, timeout=30):
        deadline = CLOCK() + timeout
        while not (result := condition()):
            if CLOCK() >= deadline:
                raise TimeoutError(
                    f"Timed out awaiting {condition.__code__.co_firstlineno}, "
                    f"workers={len(self.workers)}, snapshots={len(self.snapshot)}, "
                    f"pending={len(self.pending)}, done={len(self.done)}, "
                    f"messages={[len(s) for s in self.thread.values()]}, warnings={self.warnings[-3:]}"
                )
            self.event(deadline - CLOCK())
        return result

    def drain(self, until):
        while CLOCK() < until:
            self.event(until - CLOCK())

    def action(self, t, req, **fields):
        self.send(t, requestId=req, **fields)
        result = self.wait(lambda: self.replies.get(req))
        if not result["ok"]:
            raise RuntimeError(f"Rejected {t} ({req}): {result.get('error')}")
        return result.get("workerId")

    def hire(self, sessions):
        for i, sid in enumerate(sessions):
            wid = self.action("worker.spawn", f"hire-{i}", deskId="auto", kind="agent", resumeSessionId=sid)
            self.workers.append(wid)
            self.send("worker.attach", workerId=wid, stream=True)
            self.send("thread.watch", workerId=wid, on=True)
        self.wait(lambda: len(self.snapshot) == 6)
        # A worker may print READY before attach. A distinct response proves
        # the process is receiving input, even if READY was in the snapshot.
        self.drain(CLOCK() + 2)
        self.ping("ready")
        self.wait(lambda: not self.pending, 15)
        self.pings.clear()

    def run(self, seconds, phase):
        count = seconds * 10
        wall = int(time.time() * 1000) + 3000
        self.start = CLOCK() + (wall / 1000 - time.time())
        for wid in self.workers:
            self.line(wid, f"OFFICE_START {count} {wall}")
        self.drain(self.start)
        phase("active")
        for i in range(seconds):
            self.drain(self.start + i + 0.45)
            self.ping(str(i))
        self.wait(lambda: len(self.done) == 6 and not self.pending, 30)
        elapsed = max(self.done.values()) - self.start
        phase("settle")
        self.wait(lambda: all(len(self.thread[wid]) == seconds for wid in self.workers), 30)
        if self.data_bytes != 6 * 1024 * count or len(self.pings) != 6 * seconds:
            raise RuntimeError("Incomplete terminal workload")
        return {
            "seconds": seconds,
            "bytes": self.data_bytes,
            "elapsed_s": elapsed,
            "wire_kib_s": self.data_bytes / 1024 / elapsed,
            "probes": self.pings,
            "arrivals_ms": self.record_times,
            "thread_arrivals": self.thread_arrivals,
        }

    def dismiss(self):
        for i, wid in enumerate(self.workers):
            self.action("worker.kill", f"dismiss-{i}", workerId=wid)
