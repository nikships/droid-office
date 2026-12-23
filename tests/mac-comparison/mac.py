"""Build the two shipped Mac apps, then launch an owned office in a fresh home.

Use a new CI-only directory under /Applications for outdir. Keep it separate
from the checkout, and remove the directory after the final run. Use a new
home and project per trial. Spawn argv directly with start_new_session=True.
The child PID is the main GUI process. After measurement, dismiss all workers
through the office connection, then call stop(proc, home, project) in finally.
"""

from __future__ import annotations

import contextlib
import json
import os
import platform
import plistlib
import signal
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path

APP = "Droid Office.app"
IDENTIFIER = "com.nikships.droid-office"
BROWSERS = "DROID_OFFICE_BROWSERS_PATH"
_temps: dict[Path, tempfile.TemporaryDirectory] = {}


def _validate(variant: str) -> None:
    if variant not in {"electron", "rust"}:
        raise ValueError(f"Unknown benchmark variant {variant!r}")


def _browser_cache() -> Path:
    return Path(os.environ.get("RUNNER_TEMP", tempfile.gettempdir())).resolve() / "droid-bench-browsers"


def build(root: Path, outdir: Path, variant: str) -> Path:
    """Build from a fresh, pinned checkout on macos-26 with arm64 Node 22."""
    _validate(variant)
    if sys.platform != "darwin" or platform.machine() != "arm64":
        raise RuntimeError("The desktop benchmark requires Apple silicon macOS")
    root, outdir = Path(root).resolve(strict=True), Path(outdir).resolve()
    if not outdir.is_relative_to("/Applications") or outdir == Path("/Applications"):
        raise ValueError("Use a fresh /Applications/<unique-job-directory> to avoid move prompts")
    dest = outdir / variant / APP
    if dest.exists() or dest.is_symlink():
        raise FileExistsError(dest)
    if any((d / "node_modules").exists() for d in dest.parents):
        raise RuntimeError("The copied bundle must not resolve packages outside itself")
    if root in dest.parents:
        raise ValueError("Copy the bundle outside the checkout")
    dest.parent.mkdir(parents=True, exist_ok=True)
    env = {
        k: v
        for k, v in os.environ.items()
        if not k.startswith(("APPLE_", "CSC_", "ELECTRON_"))
        and k not in {"GH_TOKEN", "GITHUB_TOKEN", "NODE_ENV", "CARGO_TARGET_DIR"}
    }
    env.update(CI="true", HUSKY="0", MACOSX_DEPLOYMENT_TARGET="14.0")

    def run(*cmd: str | Path) -> None:
        subprocess.run(cmd, cwd=root, env=env, check=True)

    # Both packages' prepare scripts already build the UI, server and native code.
    run("npm", "ci", "--prefer-offline", "--no-audit", "--no-fund")
    if variant == "electron":
        # electron-builder skips even ad hoc signing on PRs. This isolated
        # job receives no signing secrets and explicitly selects identity "-".
        env.update(CSC_FOR_PULL_REQUEST="true", CSC_IDENTITY_AUTO_DISCOVERY="false")
        # Use the checkout's pinned builder and all original signing entitlements.
        # Request only a directory, without release archives or notarization.
        run(
            root / "node_modules/.bin/electron-builder",
            "--mac",
            "dir",
            "--arm64",
            "--publish",
            "never",
            "--config.mac.identity=-",
            "--config.mac.notarize=false",
        )
    else:
        run(root / "src/desktop/target/release/office-package", "--check")

    run("/usr/bin/ditto", root / "release/mac-arm64" / APP, dest)
    contents = dest / "Contents"
    with (contents / "Info.plist").open("rb") as f:
        info = plistlib.load(f)
    if info["CFBundleIdentifier"] != IDENTIFIER:
        raise RuntimeError("Unexpected bundle identifier")
    binary = contents / "MacOS" / info["CFBundleExecutable"]
    run("/usr/bin/lipo", binary, "-verify_arch", "arm64")
    run("/usr/bin/codesign", "--verify", "--deep", "--strict", dest)
    signature = subprocess.check_output(
        ["/usr/bin/codesign", "-dv", "--verbose=4", dest], stderr=subprocess.STDOUT
    )
    if b"Signature=adhoc" not in signature:
        raise RuntimeError(f"Expected ad hoc signing for {variant}")

    # Both apps start a browser-install child at first launch. Populate the
    # matching Playwright revision before either trial so it only does a lookup.
    cache = _browser_cache()
    env[BROWSERS] = os.environ[BROWSERS] = str(cache)
    run("node", "bin/droid-office.js", "browser", "install")
    return binary


def _seed(path: Path, data: dict) -> None:
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with path.open("x", encoding="utf-8") as f:
        json.dump(data, f)


def launch_command(
    binary: Path, variant: str, home: Path, project: Path, port: int
) -> tuple[list[str], dict[str, str], Path]:
    _validate(variant)
    binary = Path(binary).resolve(strict=True)
    home, project = Path(home).resolve(), Path(project).resolve()
    if home in (Path("/"), Path.home().resolve()) or project == home / "droid-office":
        raise ValueError("Use a fresh disposable HOME and a separate, non-default project path")
    if not 1024 <= port <= 65535 or port == 4600:
        raise ValueError("Provide a free, unprivileged, non-default port")
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", port))
    for path in [home, project]:
        path.mkdir(mode=0o700, parents=True, exist_ok=True)
    # --user-data-dir is attach-only in BOTH hosts. Set the normal settings
    # location under a per-trial Foundation and POSIX home instead. A marker
    # with no disabled directory selects positional project mode in both hosts.
    profile = home / "Library/Application Support" / IDENTIFIER
    _seed(
        profile / "settings.json",
        {
            "officeDir": str(project),
            "port": port,
            "menuBarExplained": True,
            "notify": False,
            "companionBounds": {"width": 1200, "height": 800},
        },
    )
    _seed(project / ".droid-office/local-floor.json", {})
    # Avoid exceeding Darwin's short Unix socket pathname limit for PTYs.
    temp = tempfile.TemporaryDirectory(prefix="do-bench-", dir="/tmp", ignore_cleanup_errors=True)
    _temps[home] = temp
    env = {
        k: v
        for k, v in os.environ.items()
        if k
        in {"PATH", "USER", "LOGNAME", "LANG", "LC_ALL", "DROID_OFFICE_AGENT", "DROID_OFFICE_AGENT_ARGS"}
        or k.startswith("DROID_BENCH_")
    }
    env.update(
        HOME=str(home),
        CFFIXED_USER_HOME=str(home),
        DROID_BENCH_HOME=str(home),
        TMPDIR=temp.name,
        SHELL="/bin/zsh",
        ZDOTDIR=str(home),
        DROID_OFFICE_BROWSERS_PATH=os.environ.get(BROWSERS, str(_browser_cache())),
        DROID_OFFICE_TELEMETRY="off",
        DROID_OFFICE_REMOTE_MCP="off",
        DROID_OFFICE_TAILNET_HTTPS="off",
        DROID_OFFICE_GUEST_SHARING="off",
        DROID_OFFICE_TAILSCALE_BIN="/usr/bin/false",
        DROID_OFFICE_MAX_WORKERS="6",
    )
    env.setdefault("DROID_OFFICE_AGENT", "/usr/bin/false")
    return [str(binary), "-ApplePersistence", "NO"], env, project


def _detached(project: Path) -> list[int]:
    # Both packaged PTY hosts receive the absolute info path on the command line.
    # Do not kill by app name or shared bundle ID.
    info = str(project / ".droid-office/pty-host.json")
    lines = subprocess.check_output(
        ["/bin/ps", "-axww", "-o", "pid=,command="], text=True, errors="replace"
    ).splitlines()
    result = []
    for line in lines:
        if line.endswith(" " + info) and ("office-pty " in line or "/ptyhost.js " in line):
            result.append(int(line.split(None, 1)[0]))
    return result


def stop(proc: subprocess.Popen, home: Path, project: Path) -> None:
    """Shut down the exact app and any benchmark PTY helper left after quit."""
    if proc.poll() is None:
        # Target a PID with AppKit, without GUI scripting or a bundle-ID lookup.
        script = (
            "ObjC.import('AppKit'); "
            f"$.NSRunningApplication.runningApplicationWithProcessIdentifier({proc.pid}).terminate"
        )
        with contextlib.suppress(OSError, subprocess.TimeoutExpired):
            subprocess.run(
                ["/usr/bin/osascript", "-l", "JavaScript", "-e", script],
                timeout=4,
                stdout=subprocess.DEVNULL,
                check=False,
            )
        try:
            proc.wait(timeout=12)
        except subprocess.TimeoutExpired:
            with contextlib.suppress(ProcessLookupError):
                proc.terminate()
    # The driver started a separate session; never signal its own process group.
    for sig in (signal.SIGTERM, signal.SIGKILL):
        if proc.pid != os.getpgrp():
            with contextlib.suppress(ProcessLookupError):
                os.killpg(proc.pid, sig)
        for pid in _detached(Path(project).resolve()):
            with contextlib.suppress(ProcessLookupError):
                os.kill(pid, sig)
        if sig == signal.SIGTERM:
            time.sleep(1)
    if proc.poll() is None:
        proc.kill()
    proc.wait(timeout=5)
    temp = _temps.pop(Path(home).resolve(), None)
    if temp is not None:
        temp.cleanup()
