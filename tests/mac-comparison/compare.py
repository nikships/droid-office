"""Run matched trials on a single clean, hosted macOS runner."""

from __future__ import annotations

import argparse
import json
import os
import platform
import socket
import statistics
import subprocess
import tempfile
import time
from contextlib import suppress
from pathlib import Path

import mac
from sample import Sampler
from workload import CLOCK, FIXTURE, ready, seed

BASE = "01af60e4e4e74978cea0b872063104a6e23ddde0"


def command(*args):
    return subprocess.check_output(args, text=True).strip()


def hardware():
    return dict(
        platform=platform.platform(),
        machine=platform.machine(),
        processor=command("sysctl", "-n", "machdep.cpu.brand_string"),
        logical_cpus=os.cpu_count(),
        memory=command("sysctl", "-n", "hw.memsize"),
        os=command("sw_vers"),
        node=command("node", "--version"),
        python=platform.python_version(),
        rust=command("rustc", "-Vv"),
        runner=os.environ.get("ImageVersion"),
    )


def start(argv, env, home, project, port, log, output):
    before = CLOCK()
    proc = subprocess.Popen(
        argv, env=env, cwd=project, start_new_session=True, stdout=log, stderr=subprocess.STDOUT
    )
    sampler = client = None
    try:
        if output:
            sampler = Sampler(proc.pid, home, Path(argv[0]), output).start()
        client = ready(proc, port, project)
        latency = (CLOCK() - before) * 1000
        endpoint = home / "Library/Application Support" / mac.IDENTIFIER / "quick-send.json"
        deadline = CLOCK() + 10
        while CLOCK() < deadline:
            with suppress(FileNotFoundError, json.JSONDecodeError):
                selected = json.loads(endpoint.read_text())
                if selected["pid"] == proc.pid and selected["port"] == port:
                    return proc, sampler, client, latency
            time.sleep(0.05)
        raise RuntimeError("App did not own the expected port")
    except BaseException:
        if client:
            client.ws.close()
        if sampler:
            sampler.stop()
        mac.stop(proc, home, project)
        raise


def summary(data):
    # Include full observations, including all pings, in trial.json. Keep the
    # log summary small enough for the job log API.
    def q(a):
        return statistics.quantiles(a, n=20, method="inclusive")[-1]

    pings = [p["ms"] for p in data["traffic"]["probes"]]
    delay = [t - i * 100 for times in data["traffic"]["arrivals_ms"].values() for i, t in enumerate(times)]
    thread = [
        t - (int(mark) - 1) * 100
        for rows in data["traffic"]["thread_arrivals"].values()
        for mark, t in rows
    ]
    result = {k: data[k] for k in ("arm", "trial", "cold_ms", "warm_ms", "attach_ms", "checkpoint_bytes")}
    result.update(
        ping_ms=statistics.median(pings),
        ping_p95_ms=q(pings),
        delivery_ms=statistics.median(delay),
        delivery_p95_ms=q(delay),
        thread_ms=statistics.median(thread),
        thread_p95_ms=q(thread),
        kib_s=data["traffic"]["wire_kib_s"],
        seconds=data["traffic"]["seconds"],
    )
    for phase in ("idle", "seated", "active"):
        r = data["phases"][phase]
        result[phase] = dict(
            cpu=r["cpu_percent_weighted"],
            cpu_p95=r["cpu_percent"]["p95"],
            rss=r["rss_mib"]["median"],
            rss_p95=r["rss_mib"]["p95"],
            count=r["processes"]["median"],
            strict_rss=r["strict_rss_mib"]["median"],
            incomplete=r["incomplete_samples"],
            missing=r["root_missing_samples"],
            ambiguous=r["ambiguous_webkit_samples"],
            webkit=r["webkit_processes"]["median"],
            footprint=r["footprint_mib"] and r["footprint_mib"]["median"],
        )
    return result


def reconnect(proc, port, project, workers):
    before = CLOCK()
    new = ready(proc, port, project)
    try:
        for wid in workers:
            new.send("worker.attach", workerId=wid, stream=True)
        new.wait(lambda: all(w in new.snapshot for w in workers))
        attach_ms = 1000 * (CLOCK() - before)
        sizes = [new.snapshot[w] for w in workers]
        if any(s["format"] != "ghostty-v1" or s["bytes"] == 0 for s in sizes):
            raise RuntimeError("Did not receive six complete checkpoints")
        new.workers = workers
        new.ping("reconnected")
        new.wait(lambda: not new.pending, 10)
        return new, attach_ms, sizes
    except BaseException:
        new.ws.close()
        raise


def trial(arm, binary, out, trial_no, *, idle=30, active=45, validate=False):
    result = dict(arm=arm, trial=trial_no)
    dest = out / f"{trial_no}-{arm}"
    dest.mkdir()
    with tempfile.TemporaryDirectory(prefix="do-ab-", dir="/tmp", ignore_cleanup_errors=True) as temp:
        scratch = Path(temp).resolve()
        home = scratch / "h"
        project = scratch / "floor"
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            port = s.getsockname()[1]
        argv, env, _ = mac.launch_command(binary, arm, home, project, port)
        subprocess.run(["git", "init", "-q"], cwd=project, env=env, check=True)
        sessions = seed(project, env)
        with (scratch / "process.log").open("w") as log:
            try:
                proc, sampler, client, result["cold_ms"] = start(
                    argv, env, home, project, port, log, None if validate else dest
                )
                phase = sampler.phase if sampler else lambda name: None
                try:
                    phase("warmup")
                    client.drain(CLOCK() + (2 if validate else 20))
                    phase("idle")
                    client.drain(CLOCK() + idle)
                    phase("hire")
                    client.hire(sessions)
                    result["geometry"] = client.snapshot.copy()
                    phase("seated")
                    client.drain(CLOCK() + idle)
                    phase("start")
                    result["traffic"] = client.run(active, phase)
                    phase("reconnect")
                    workers = client.workers
                    client.ws.close()
                    client, elapsed, snapshots = reconnect(proc, port, project, workers)
                    result.update(
                        attach_ms=elapsed,
                        checkpoints=snapshots,
                        checkpoint_bytes=sum(s["bytes"] for s in snapshots),
                    )
                    if sampler:
                        result["phases"] = sampler.stop()
                    client.dismiss()
                    client.drain(CLOCK() + 1)
                finally:
                    if sampler:
                        sampler.stop()
                    client.ws.close()
                    mac.stop(proc, home, project)
                # Cold means a fresh profile. Warm uses the same profile and
                # checkout, with all six workers dismissed before relaunch.
                with tempfile.TemporaryDirectory(prefix="do-warm-", dir="/tmp") as temp2:
                    env["TMPDIR"] = temp2
                    proc, _, client, result["warm_ms"] = start(argv, env, home, project, port, log, None)
                    try:
                        if client.welcome["workers"]:
                            raise RuntimeError("Wrong initial state for warm start")
                        client.drain(CLOCK() + 2)
                    finally:
                        client.ws.close()
                        mac.stop(proc, home, project)
            except BaseException:
                # This is always a disposable test home without credentials.
                log.flush()
                print((scratch / "process.log").read_text(errors="replace")[-1400:], flush=True)
                raise
    if validate:
        print(arm, "protocol PASS", flush=True)
        return
    (dest / "trial.json").write_text(json.dumps(result))
    row = summary(result)
    print("TRIAL", json.dumps(row), flush=True)
    return row


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("baseline", type=Path)
    parser.add_argument("candidate", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--validate", action="store_true", help="Check fixtures only, without sampling")
    args = parser.parse_args()
    if os.environ.get("GITHUB_ACTIONS") != "true" or platform.system() != "Darwin":
        raise SystemExit("Requires an isolated macOS Actions runner.")
    roots = {"electron": args.baseline.resolve(), "rust": args.candidate.resolve()}
    commits = {arm: command("git", "-C", str(root), "rev-parse", "HEAD") for arm, root in roots.items()}
    if commits["electron"] != BASE or commits["rust"] != os.environ["REVISION"]:
        raise RuntimeError("Unexpected revision")
    out = args.output.resolve()
    out.mkdir(exist_ok=True, parents=True)
    metadata = dict(commits=commits, hardware=hardware(), validation=args.validate)
    print("METADATA", json.dumps(metadata), flush=True)
    (out / "metadata.json").write_text(json.dumps(metadata, indent=2))
    with tempfile.TemporaryDirectory(prefix="DroidBench-", dir="/Applications") as d:
        apps = {}
        for arm, root in roots.items():
            apps[arm] = mac.build(root, Path(d), arm)
            if args.validate:
                os.environ["DROID_OFFICE_AGENT"] = str(FIXTURE)
                trial(arm, apps[arm], out, 0, idle=1, active=3, validate=True)
                del os.environ["DROID_OFFICE_AGENT"]
        if args.validate:
            return
        os.environ["DROID_OFFICE_AGENT"] = str(FIXTURE)
        # All trials share one runner and neither app runs during the other's trial.
        rows = []
        for n in range(1, 5):
            order = ["electron", "rust"] if n % 2 else ["rust", "electron"]
            for arm in order:
                print("START", n, arm, flush=True)
                row = trial(arm, apps[arm], out, n, active=180 if n == 4 else 45)
                rows.append(row)
                (out / "trials.json").write_text(json.dumps(rows, indent=2))
                time.sleep(5)


if __name__ == "__main__":
    main()
