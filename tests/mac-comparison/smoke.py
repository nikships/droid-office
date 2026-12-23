"""Exercise the deterministic protocol in a temporary standalone office. No timing report."""

import os
import signal
import socket
import subprocess
import sys
import tempfile
from pathlib import Path

import mac
import workload
from compare import reconnect

root = Path.cwd()
with tempfile.TemporaryDirectory(prefix="check-") as d:
    home = Path(d).resolve() / "home"
    project = home / "floor"
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    os.environ.update(DROID_OFFICE_AGENT=str(workload.FIXTURE))
    _, env, _ = mac.launch_command(Path(sys.executable), "rust", home, project, port)
    env["SHELL"] = "/bin/bash"
    subprocess.run(["git", "init", "-q"], cwd=project, env=env, check=True)
    sessions = workload.seed(project, env)
    proc = subprocess.Popen(
        ["node", str(root / "bin/droid-office.js"), str(project), "--port", str(port)],
        env=env,
        cwd=project,
        start_new_session=True,
    )
    try:
        c = workload.ready(proc, port, project)
        print("ready", flush=True)
        c.hire(sessions)
        print("six active PTYs", flush=True)
        c.run(2, lambda phase: None)
        print("all PTY bytes, Thread and input probes verified", flush=True)
        c.ws.close()
        c, _, _ = reconnect(proc, port, project, c.workers)
        print("six checkpoints and post-reconnect input verified", flush=True)
        c.dismiss()
        c.ws.close()
    finally:
        if proc.poll() is None:
            proc.send_signal(signal.SIGINT)
            proc.wait(timeout=10)
        for pid in mac._detached(project):
            os.kill(pid, signal.SIGTERM)
