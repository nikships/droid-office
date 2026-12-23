# Desktop process sampling

Use Python 3.11+ and install the pinned dependency with
`python3 -m pip install psutil==7.2.2`. Run `python3 -m unittest -v test_sample`
for fixture-only checks. No administrator access is required.

Set `DROID_BENCH_HOME`, `HOME`, and `CFFIXED_USER_HOME` to the unique,
resolved, disposable home for **only the app**. Launch the bundle executable
directly and start sampling immediately after launch.

```python
from sample import Sampler

sampler = Sampler(proc.pid, home, binary, output).start()
try:
    # Wait for readiness before each corresponding phase transition.
    sampler.phase("idle")
    # ... idle interval ...
    sampler.phase("active")
    # ... measured work ...
finally:
    phases = sampler.stop()  # before initiating app shutdown
```

`output` is a trial-specific directory or a path ending in `.jsonl`.
`samples.jsonl` contains epoch seconds, monotonic timestamps, phase, member
PIDs, attribution, CPU counters and per-process memory. Keep each arm in
a separate directory. Start records the startup baseline. Transitions take
a final sample for the previous phase. Use stable windows of at least 30 s.
Short first/last intervals may affect percentile estimates.

## Attribution and interpretation

- Sample roughly every second and on phase changes. Retain observed children
  across reparenting by PID and creation time. Also count detached processes
  matching this isolated home or running from this trial's app bundle.
- On macOS, dynamically probe the [responsible PID interface](https://chromium.googlesource.com/chromium/src/+/HEAD/base/process/process_info_mac.mm)
  and [XNU resource coalition](https://raw.githubusercontent.com/apple-oss-distributions/xnu/main/bsd/sys/proc_info_private.h).
  Services attributed directly to a tracked PID or to a distinct app resource
  coalition count in the strict totals. These interfaces may be unavailable.
- Only on a dedicated GitHub Actions host, new WebKit services sharing the
  app's launcher responsibility or shared resource coalition also enter the
  estimated total. These might be unrelated. Keep other webviews and browsers
  closed. Report the estimate and strict totals, plus estimated WebKit counts.
  Unassigned WebKit PIDs are excluded. Check raw process rosters for the
  renderer(s), worker count, engine and detached PTY helper. Reject runs with
  missing root, unreadable processes, missing renderers or ambiguous ownership.
- CPU measures user + system seconds accrued per member divided by elapsed
  monotonic time. 100% means one logical core. A newly observed process born
  inside an interval contributes its accumulated CPU. Late-discovered processes
  start at baseline. Work after a process's last sample and short-lived processes
  that start and exit between samples are missed. Parent child-time counters
  are excluded to avoid double-counting. Report time-weighted CPU alongside
  sample medians and nearest-rank p95.
- RSS is summed in MiB and may double-count shared pages. macOS also reports
  [physical footprint](https://github.com/apple/darwin-xnu/blob/main/bsd/sys/resource.h)
  when available for every member. Memory misses transient peaks. No values
  include the sampler itself. The sampler never sends signals to the app.
