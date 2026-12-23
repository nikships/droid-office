#!/usr/bin/env python3
"""Local deterministic PTY + transcript fixture. See PROTOCOL.md."""

import datetime as dt
import http.client
import json
import os
import pwd
import re
import select
import sys
import termios
import time
import urllib.parse
from pathlib import Path

IDS = ["6b000000-0000-4000-8000-%012d" % n for n in range(1, 7)]
BASE_MS = 1767225600000
TICK_NS = 100_000_000
PAYLOAD = b"0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ.-" * 16


def emit(data):
    rest = memoryview(data)
    while rest:
        rest = rest[os.write(1, rest) :]


def line(text):
    emit((text + "\r\n").encode("ascii"))


def timestamp(ms):
    return (
        dt.datetime.fromtimestamp(ms / 1000, dt.timezone.utc)
        .isoformat(timespec="milliseconds")
        .replace("+00:00", "Z")
    )


def message(sid, index, role, text, ms):
    return {
        "type": "message",
        "id": "%s-%08d" % (sid, index),
        "timestamp": timestamp(ms),
        "message": {"role": role, "content": [{"type": "text", "text": text}]},
    }


def encode(row):
    return (json.dumps(row, separators=(",", ":"), ensure_ascii=True) + "\n").encode()


def sessions(cwd):
    home = Path(os.environ["HOME"]).resolve()
    if home == Path(pwd.getpwuid(os.getuid()).pw_dir).resolve() or home == Path("/"):
        raise SystemExit("This fixture requires a separate, isolated HOME.")
    root = home / ".factory" / "sessions" / re.sub(r"[^a-zA-Z0-9-]", "-", str(cwd))
    if root.resolve() != root:
        raise SystemExit("Refusing redirected session storage")
    return root


def seed(cwd):
    cwd = Path(cwd).resolve(strict=True)
    root = sessions(cwd)
    root.mkdir(parents=True, exist_ok=True)
    for i, sid in enumerate(IDS, 1):
        with (root / (sid + ".jsonl")).open("xb") as out:
            out.write(
                encode(
                    {
                        "type": "session_start",
                        "id": sid,
                        "cwd": str(cwd),
                        "timestamp": timestamp(BASE_MS),
                        "title": "Office fixture %d" % i,
                    }
                )
            )
            out.write(encode(message(sid, 0, "user", "Prepare deterministic fixture %d" % i, BASE_MS + 1)))
            out.write(encode(message(sid, 1, "assistant", "Ready.", BASE_MS + 2)))
    print(json.dumps(IDS))


def hook(event, sid, path, **extra):
    # Direct loopback HTTP only. Never consult proxies, .netrc, or Factory.
    url = urllib.parse.urlsplit(os.environ["DROID_OFFICE_HOOK_URL"])
    if url.scheme != "http" or url.hostname not in ("127.0.0.1", "::1") or not url.port:
        raise SystemExit("Expected loopback hook URL")
    q = urllib.parse.urlencode({"worker": os.environ["DROID_OFFICE_WORKER_ID"], "event": event, "v": "2"})
    payload = {
        "hook_event_name": event,
        "session_id": sid,
        "transcript_path": str(path),
        "cwd": str(Path.cwd()),
        **extra,
    }
    conn = http.client.HTTPConnection(url.hostname, url.port, timeout=3)
    try:
        conn.request(
            "POST",
            "/hooks/droid?" + q,
            body=encode(payload),
            headers={
                "Content-Type": "application/json",
                "Authorization": "Bearer " + os.environ["DROID_OFFICE_HOOK_TOKEN"],
            },
        )
        response = conn.getresponse()
        response.read()
        if not 200 <= response.status < 300:
            raise SystemExit("Hook %s failed with HTTP %d" % (event, response.status))
    finally:
        conn.close()


def data(seq):
    prefix = b"OFFICE_DATA %08d " % seq
    return prefix + PAYLOAD[: 1022 - len(prefix)] + b"\r\n"


def serve(sid, cwd):
    if sid not in IDS:
        raise SystemExit("Expected a seeded benchmark session")
    path = sessions(Path(cwd).resolve(strict=True)) / (sid + ".jsonl")
    if path.is_symlink() or not path.is_file():
        raise SystemExit("Run --seed first in the same isolated HOME")
    prior = termios.tcgetattr(0)
    raw = termios.tcgetattr(0)
    raw[0] &= ~(termios.ICRNL | termios.INLCR | termios.IGNCR | termios.IXON)
    raw[1] &= ~termios.OPOST
    raw[3] &= ~(termios.ECHO | termios.ECHONL | termios.ICANON)
    raw[6][termios.VMIN] = 1
    raw[6][termios.VTIME] = 0
    termios.tcsetattr(0, termios.TCSANOW, raw)
    try:
        with path.open("ab", buffering=0) as transcript:
            hook("SessionStart", sid, path, source="resume")
            line("OFFICE_READY")
            start = None
            count = wall = seq = 0
            buf = b""
            msg = 2
            while True:
                now = time.monotonic_ns()
                if start is not None and now >= start + seq * TICK_NS:
                    seq += 1
                    emit(data(seq))
                    if seq % 10 == 0:
                        transcript.write(
                            encode(
                                message(
                                    sid,
                                    msg,
                                    "assistant",
                                    "OFFICE_THREAD %08d" % seq,
                                    wall + (seq - 1) * 100,
                                )
                            )
                        )
                        msg += 1
                    if seq == count:
                        start = None
                        hook("Stop", sid, path, stop_hook_active=False)
                        line("OFFICE_DONE %d" % count)
                wait = (
                    None if start is None else max(0.0, (start + seq * TICK_NS - time.monotonic_ns()) / 1e9)
                )
                if not select.select([0], [], [], wait)[0]:
                    continue
                more = os.read(0, 4096)
                if not more:
                    break
                buf += more.replace(b"\r", b"\n")
                if len(buf) > 65536:
                    raise SystemExit("Input too long")
                while b"\n" in buf:
                    cmd, buf = buf.split(b"\n", 1)
                    cmd = cmd.replace(b"\x1b[200~", b"").replace(b"\x1b[201~", b"").strip()
                    if not cmd:
                        continue
                    ping = re.fullmatch(rb"OFFICE_PING ([!-~]{1,128})", cmd)
                    run = re.fullmatch(rb"OFFICE_START ([1-9][0-9]{0,7}) ([0-9]{1,14})", cmd)
                    if ping:
                        line("OFFICE_PONG " + ping[1].decode("ascii"))
                    elif run and start is None:
                        count, wall = int(run[1]), int(run[2])
                        start = time.monotonic_ns() + wall * 1_000_000 - time.time_ns()
                        seq = 0
                        prompt = "Run %d deterministic records" % count
                        transcript.write(encode(message(sid, msg, "user", prompt, wall)))
                        msg += 1
                        hook("UserPromptSubmit", sid, path, prompt=prompt)
                    elif cmd in (b"OFFICE_EXIT", b"/exit", b"exit"):
                        return
                    else:
                        line("OFFICE_INVALID")
    finally:
        if os.isatty(0):
            termios.tcsetattr(0, termios.TCSANOW, prior)


def main(args):
    os.umask(0o077)
    if args in (["--version"], ["-v"], ["version"]):
        print("0.99.0")
    elif len(args) == 2 and args[0] == "--seed":
        seed(args[1])
    elif "--resume" in args and os.isatty(0) and os.isatty(1):
        cwd = args[args.index("--cwd") + 1] if "--cwd" in args else os.getcwd()
        serve(args[args.index("--resume") + 1], cwd)
    else:
        raise SystemExit("Fixture supports --version, --seed <cwd> or PTY --resume <id> only")


if __name__ == "__main__":
    main(sys.argv[1:])
