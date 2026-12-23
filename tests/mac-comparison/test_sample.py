import json
import os
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

import sample


class SamplerTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.home = Path(self.temp.name).resolve()

    def launch(self, script, env=None):
        child = subprocess.Popen([sys.executable, "-c", script], env=env, start_new_session=True)
        self.addCleanup(child.wait, 5)
        self.addCleanup(child.kill)
        return child.pid

    def test_phases_and_isolation(self):
        root = self.launch("import time;time.sleep(20)")
        detached = self.launch(
            "import time;time.sleep(20)",
            {**os.environ, "DROID_BENCH_HOME": str(self.home), "PRIVATE": "secret-sentinel"},
        )
        unrelated = self.launch("import time;time.sleep(20)")
        # Use a short interval to exercise timer and boundary samples.
        with patch.object(sample, "INTERVAL", 0.1):
            s = sample.Sampler(root, self.home, Path(sys.executable), self.home).start()
            try:
                s.phase("ready")
                time.sleep(0.45)
                s.phase("work")
                time.sleep(0.25)
            finally:
                totals = s.stop()
        self.assertEqual(totals, s.stop())
        self.assertGreater(totals["ready"]["samples"], 1)
        self.assertGreater(totals["work"]["rss_mib"]["median"], 0)
        self.assertEqual(totals["work"]["root_missing_samples"], 0)
        raw = s.path.read_text()
        self.assertNotIn("secret-sentinel", raw)
        for line in raw.splitlines():
            row = json.loads(line)
            pids = {p["pid"] for p in row["members"]}
            self.assertTrue({root, detached} <= pids)
            self.assertNotIn(unrelated, pids)
            self.assertEqual(row["processes"], len(pids))

    def test_webkit_and_reparenting(self):
        s = sample.Sampler(os.getpid(), self.home, Path("/nonexistent"), self.home)
        s.pid, s.birth = 10, 1.0
        rows = {
            10: (None, 1.0, 1, "office"),
            11: (None, 2.0, 10, "node"),
            12: (None, 2.0, 1, "com.apple.WebKit.WebContent"),
            13: (None, 2.0, 1, "com.apple.WebKit.Networking"),
            14: (None, 2.0, 1, "com.apple.WebKit.GPU"),
        }
        owners = {10: 42, 12: 10, 13: 42, 14: 987}
        with (
            patch.object(sample, "_responsible", owners.get),
            patch.dict(os.environ, GITHUB_ACTIONS="true"),
            patch.object(sample, "_matches_home", return_value=False),
        ):
            selected, missing, _ = s._owners(rows)
            self.assertEqual(selected[11], "child")
            self.assertEqual(selected[12], "responsibility")
            self.assertEqual(selected[13], "estimated-webkit")
            self.assertEqual(missing, [14])
            rows[11] = (None, 2.0, 1, "node")
            self.assertIn(11, s._owners(rows)[0])
            rows[11] = (None, 3.0, 1, "other")
            self.assertNotIn(11, s._owners(rows)[0])

    def test_cpu_delta_and_birth(self):
        from types import SimpleNamespace
        from unittest.mock import MagicMock

        s = sample.Sampler(os.getpid(), self.home, Path("/nonexistent"), self.home)
        s._stream = open(s.path, "w")
        self.addCleanup(s._stream.close)
        s._last_time = 10
        s._last_wall = 100
        s.pid, s.birth = 10, 90
        s._previous = {(10, 90): 12.0, (11, 98): 200}

        def proc(cpu):
            p = MagicMock()
            p.cpu_times.return_value = SimpleNamespace(user=cpu, system=0.25)
            p.memory_info.return_value = SimpleNamespace(rss=sample.MIB)
            return p

        s._snapshot = lambda: {
            10: (proc(13), 90, 1, "app"),
            11: (proc(0.25), 101, 10, "new"),
            12: (proc(20), 99, 10, "observed-late"),
        }
        with (
            patch.object(sample.time, "monotonic", return_value=12),
            patch.object(sample, "_usage", return_value=None),
            patch.object(sample, "_responsible", return_value=None),
        ):
            s._sample()
        row = s._phases["startup"][0]
        self.assertEqual(row["cpu_s"], 1.75)
        self.assertEqual(row["cpu_percent"], 87.5)
        self.assertEqual(row["rss_mib"], 3)
        self.assertEqual(row["processes"], 3)


if __name__ == "__main__":
    unittest.main()
