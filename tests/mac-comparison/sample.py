"""One arm of the desktop comparison. Python >=3.11, pip install psutil==7.2.2.

Call start immediately after spawning the app. Pass a unique, resolved HOME to
that process as both HOME and DROID_BENCH_HOME. No environment, argv, full path,
or other application content is written. CPU is 100% per logical core. RSS is
summed over processes and can count shared pages more than once. Footprint is a
separate macOS measurement. See SAMPLER.md for the attribution rules.
"""

from __future__ import annotations

import ctypes
import json
import math
import os
import statistics
import sys
import threading
import time
from pathlib import Path

import psutil

MIB = 1024**2
ERRORS = (psutil.Error, OSError)
INTERVAL = 1.0


class _Usage(ctypes.Structure):
    # rusage_info_v0, XNU bsd/sys/resource.h
    _fields_ = [("uuid", ctypes.c_uint8 * 16)] + [
        (name, ctypes.c_uint64)
        for name in (
            "user",
            "system",
            "pkg_wakeups",
            "irq_wakeups",
            "pageins",
            "wired",
            "resident",
            "footprint",
            "start",
            "exit",
        )
    ]


def _symbol(name, args, libraries):
    if sys.platform == "darwin":
        for library in libraries:
            try:
                function = getattr(ctypes.CDLL(library), name)
                function.argtypes = args
                function.restype = ctypes.c_int
                return function
            except (AttributeError, OSError):
                pass
    return None


_RESPONSIBLE = _symbol(
    "responsibility_get_pid_responsible_for_pid",
    [ctypes.c_int],
    [None, "/usr/lib/libSystem.B.dylib", "/usr/lib/system/libquarantine.dylib"],
)
_USAGE = _symbol(
    "proc_pid_rusage",
    [ctypes.c_int, ctypes.c_int, ctypes.POINTER(_Usage)],
    [None, "/usr/lib/libproc.dylib"],
)


_PIDINFO = _symbol(
    "proc_pidinfo",
    [ctypes.c_int, ctypes.c_int, ctypes.c_uint64, ctypes.c_void_p, ctypes.c_int],
    [None, "/usr/lib/libproc.dylib"],
)


def _coalition(pid):
    # XNU proc_info_private.h, PROC_PIDCOALITIONINFO, resource ID at index 0.
    if _PIDINFO:
        ids = (ctypes.c_uint64 * 2)()
        size = ctypes.sizeof(ids)
        if _PIDINFO(pid, 20, 0, ctypes.byref(ids), size) == size:
            return ids[0] or None
    return None


def _responsible(pid):
    if _RESPONSIBLE:
        value = _RESPONSIBLE(pid)
        if value > 1:
            return value
    return None


def _usage(pid):
    if _USAGE:
        data = _Usage()
        if _USAGE(pid, 0, ctypes.byref(data)) == 0:
            return data
    return None


def _statistics(values):
    ordered = sorted(v for v in values if v is not None)
    if not ordered:
        return None
    return {
        "median": statistics.median(ordered),
        "p95": ordered[math.ceil(0.95 * len(ordered)) - 1],
        "max": ordered[-1],
        "mean": statistics.fmean(ordered),
    }


def _summary(rows):
    samples = [r for r in rows if r["interval_s"] > 0]
    seconds = sum(r["interval_s"] for r in samples)
    cpu_s = sum(r["cpu_s"] for r in samples)
    return {
        "samples": len(samples),
        "seconds": seconds,
        "cpu_s": cpu_s,
        "cpu_percent_weighted": 100 * cpu_s / seconds if seconds else None,
        "root_missing_samples": sum(not r["root_alive"] for r in samples),
        "incomplete_samples": sum(bool(r["unreadable_pids"]) for r in samples),
        "ambiguous_webkit_samples": sum(bool(r["unassigned_webkit"]) for r in samples),
        "observed_names": sorted({p["name"] for r in samples for p in r["members"]}),
        **{
            k: _statistics(r[k] for r in samples)
            for k in (
                "cpu_percent",
                "rss_mib",
                "processes",
                "footprint_mib",
                "webkit_processes",
                "estimated_webkit_processes",
                "strict_cpu_percent",
                "strict_rss_mib",
                "sample_ms",
            )
        },
    }


def _webkit(name):
    return name.lower().startswith(("com.apple.webkit", "webkit."))


def _matches_home(process, home):
    try:
        env = process.environ()
        return home in (env.get("DROID_BENCH_HOME"), env.get("HOME"), env.get("CFFIXED_USER_HOME"))
    except ERRORS:
        return False


class Sampler:
    """Start once, phase at each boundary, stop before terminating the app."""

    def __init__(self, pid: int, home: Path, binary: Path, output: Path):
        self.pid = pid
        self.birth = psutil.Process(pid).create_time()
        self.home = str(Path(home).resolve())
        executable = Path(binary).resolve()
        self.contents = next(
            (p for p in executable.parents if p.name == "Contents" and p.parent.suffix == ".app"), None
        )
        if executable.suffix == ".app":
            self.contents = executable / "Contents"
        output = Path(output)
        self.path = output if output.suffix == ".jsonl" else output / "samples.jsonl"
        self._lock = threading.Lock()
        self._done = threading.Event()
        self._worker = threading.Thread(target=self._run, name="process-sampler", daemon=True)
        self._phase = "startup"
        self._previous = {}
        self._known = {}
        self._last_time = self._last_wall = None
        self._phases = {}
        self._failure = None
        self._stream = None
        self._result = None

    def start(self):
        if self._stream is not None:
            raise RuntimeError("Sampler already started")
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self._stream = self.path.open("w", encoding="utf8", buffering=1)
        try:
            self._sample()
            self._worker.start()
        except BaseException:
            self._stream.close()
            raise
        return self

    def phase(self, name: str):
        if not name:
            raise ValueError("Empty phase")
        with self._lock:
            if self._failure:
                raise RuntimeError("Process sampler failed") from self._failure
            if not self._stream or self._done.is_set():
                raise RuntimeError("Sampler not active")
            if self._phase != name:
                self._sample()
                self._phase = name

    def stop(self) -> dict:
        if self._result is not None:
            return self._result
        if not self._stream:
            raise RuntimeError("Sampler not started")
        self._done.set()
        self._worker.join()
        try:
            if self._failure:
                raise RuntimeError("Process sampler failed") from self._failure
            self._sample()
        finally:
            self._stream.close()
        self._result = {name: _summary(rows) for name, rows in self._phases.items()}
        return self._result

    def _run(self):
        try:
            while not self._done.is_set():
                delay = INTERVAL - (time.monotonic() - self._last_time)
                if self._done.wait(max(0.0, delay)):
                    return
                with self._lock:
                    if not self._done.is_set() and time.monotonic() - self._last_time >= INTERVAL:
                        self._sample()
        except Exception as error:
            self._failure = error
            self._done.set()

    def _snapshot(self):
        # Use fresh Process objects to detect PID reuse across intervals.
        found = {}
        for pid in psutil.pids():
            if pid == os.getpid():
                continue
            try:
                proc = psutil.Process(pid)
                born = proc.create_time()
                if born < self.birth:
                    continue
                with proc.oneshot():
                    if proc.status() != psutil.STATUS_ZOMBIE:
                        found[pid] = (proc, born, proc.ppid(), proc.name() or "?")
            except ERRORS:
                continue
        return found

    def _owners(self, found):
        selected, candidates, responsible = {}, set(), {}
        root_owner = _responsible(self.pid) if self.pid in found else None
        root_group = _coalition(self.pid) if self.pid in found else None
        harness_group = _coalition(os.getpid())
        shared_group = set()
        for pid, (proc, born, parent, name) in found.items():
            if pid == self.pid and born == self.birth:
                selected[pid] = "root"
                continue
            known = self._known.get((pid, born))
            if known:
                selected[pid] = known
                continue
            webkit = _webkit(name)
            if webkit:
                candidates.add(pid)
                if root_group and _coalition(pid) == root_group:
                    if harness_group and harness_group != root_group:
                        selected[pid] = "app-coalition"
                        continue
                    shared_group.add(pid)
            if parent not in found or webkit:
                responsible[pid] = _responsible(pid)
                if self.contents:
                    try:
                        if Path(proc.exe()).is_relative_to(self.contents):
                            selected[pid] = "bundle"
                            continue
                    except ERRORS:
                        pass
                if not webkit and _matches_home(proc, self.home):
                    selected[pid] = "isolated-home"

        # Close the tree transitively. Only attribute to a tracked PID, never
        # to an arbitrary parent shared by the Python harness and the app.
        def expand():
            while True:
                before = len(selected)
                for pid, (_, born, parent, _) in found.items():
                    if pid in selected:
                        continue
                    for link, reason in ((parent, "child"), (responsible.get(pid), "responsibility")):
                        if link in selected and found[link][1] <= born:
                            selected[pid] = (
                                "estimated-webkit" if selected[link] == "estimated-webkit" else reason
                            )
                            break
                if len(selected) == before:
                    break

        expand()
        # A directly spawned Mac GUI may share its runner's responsible PID.
        # Only estimate new WebKit services in the isolated CI run. Report a
        # second strict total without that estimate, and log unresolved PIDs.
        if os.environ.get("GITHUB_ACTIONS") == "true" and (root_owner or shared_group):
            for pid in candidates - selected.keys():
                if pid in shared_group or (root_owner and responsible.get(pid) == root_owner):
                    selected[pid] = "estimated-webkit"
            expand()
        self._known = {(pid, found[pid][1]): why for pid, why in selected.items()}
        return selected, sorted(candidates - selected.keys()), responsible

    def _sample(self):
        started = time.monotonic()
        found = self._snapshot()
        selected, missing, responsible = self._owners(found)
        now = time.monotonic()
        wall = time.time()
        elapsed = 0.0 if self._last_time is None else now - self._last_time
        current, members, unreadable = {}, [], []
        for pid, why in sorted(selected.items()):
            proc, birth, parent, name = found[pid]
            usage = _usage(pid)
            try:
                with proc.oneshot():
                    cpu = proc.cpu_times()
                    total = cpu.user + cpu.system
                    rss = proc.memory_info().rss
            except ERRORS:
                unreadable.append(pid)
                continue
            ident = (pid, birth)
            previous = self._previous.get(ident)
            # Include CPU since creation for a genuinely new process. An
            # older process first discovered late starts with a fresh baseline.
            delta = (
                max(0.0, total - previous)
                if previous is not None
                else total
                if self._last_wall is not None and birth >= self._last_wall
                else 0.0
            )
            current[ident] = total
            members.append(
                {
                    "pid": pid,
                    "ppid": parent,
                    "created": birth,
                    "name": name,
                    "attribution": why,
                    "responsible_pid": responsible.get(pid),
                    "cpu_total_s": total,
                    "cpu_delta_s": delta,
                    "rss_bytes": rss,
                    "footprint_bytes": usage.footprint if usage else None,
                }
            )
        strict = [p for p in members if p["attribution"] != "estimated-webkit"]
        cpu_s = sum(p["cpu_delta_s"] for p in members)
        footprints = [p["footprint_bytes"] for p in members]
        row = {
            "timestamp": wall,
            "monotonic": now,
            "phase": self._phase,
            "interval_s": elapsed,
            "sample_ms": (time.monotonic() - started) * 1000,
            "root_alive": self.pid in selected,
            "processes": len(members),
            "cpu_s": cpu_s,
            "cpu_percent": 100 * cpu_s / elapsed if elapsed else None,
            "rss_mib": sum(p["rss_bytes"] for p in members) / MIB,
            "strict_cpu_percent": 100 * sum(p["cpu_delta_s"] for p in strict) / elapsed
            if elapsed
            else None,
            "strict_rss_mib": sum(p["rss_bytes"] for p in strict) / MIB,
            "footprint_mib": sum(footprints) / MIB
            if footprints and None not in footprints and not unreadable
            else None,
            "webkit_processes": sum(_webkit(p["name"]) for p in members),
            "estimated_webkit_processes": len(members) - len(strict),
            "unassigned_webkit": missing,
            "unreadable_pids": unreadable,
            "responsibility_api": bool(_RESPONSIBLE),
            "coalition_api": bool(_PIDINFO),
            "members": members,
        }
        self._stream.write(json.dumps(row, separators=(",", ":"), allow_nan=False) + "\n")
        self._phases.setdefault(self._phase, []).append(row)
        self._last_time, self._last_wall = now, wall
        self._previous = current
