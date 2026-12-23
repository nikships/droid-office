# Six-worker Mac comparison

The two arms are the Electron app at the original #707 head, `01af60e4e4e74978cea0b872063104a6e23ddde0`, and the current PR head. They share a single hosted Apple silicon machine. Both apps are ad hoc signed and copied out of their checkouts before launch. The harness never requests publication or release credentials.

The comparison workflow currently runs `--validate`. It exercises hiring, input, output, Thread updates, reconnection, dismissal and restart for both packages. This mode does not collect process samples or issue a speed comparison.

## Protocol check on a development machine

With the app built by `npm ci` and a temporary virtual environment running Python 3.11 or newer, run these commands from the checkout.

```sh
python3 -m pip install -r tests/mac-comparison/requirements.txt
(cd tests/mac-comparison && python3 -m unittest test_sample && python3 test_worker.py)
python3 tests/mac-comparison/smoke.py
```

The smoke test starts a disposable CLI office. It does not open a desktop window or generate performance results. The [fixture protocol](PROTOCOL.md) uses six real worker PTYs and synthetic agent processes. They resume seeded local conversations, emit a fixed terminal stream and append transcript entries. It never sends a model request. It does not measure live model throughput, account login, fresh session provisioning or cloud latency.

## Paired measurement mode

The full mode on a clean macOS runner uses `python3 tests/mac-comparison/compare.py BASELINE CANDIDATE OUTPUT`. Both checkouts must be fresh and `REVISION` must equal the full candidate SHA. Use the same prerequisites as the workflow. It checks the pinned baseline and candidate commits. A test-specific home, temporary directory, office and Git repository isolate each run. An ownership check requires the launched app's PID and port in its Quick Send file. Each host receives the same 1,200 by 800 window settings and one additional local WebSocket observer with compression disabled.

- Run three paired 45-second trials, alternating the first app. Use a fourth pair for a 180-second sustained run. Do not mix that pair into the short-run distribution.
- Record startup to a local owner welcome for the selected checkout from the running office. Cold means a fresh profile with the browser already installed. Warm is the same profile after the workers and app have quit. File system caches are not flushed. This measurement does not establish first paint or input-to-pixel latency.
- Allow 20 seconds after startup, then measure 30 seconds idle, hire the six agents, verify input replies, and measure 30 seconds with six seated workers. Start all six on one deadline. Each produces ten 1,024-byte records and one transcript update per second. Send a unique input probe to each worker every second.
- Count every record, compare contents byte for byte, and require all probes and transcript markers. Record input-to-PONG latency at the observer and record arrivals against their scheduled times. This measures a paced workload with an offered rate of 60 KiB/s across the workers. It is not a saturation test.
- Close the observer, attach again, require six nonempty Ghostty checkpoints and confirm each terminal still responds. Dismiss all workers before restarting. Stop the GUI app and its own detached helpers before the next trial.
- [Sampler details](SAMPLER.md) explain CPU, memory and helper attribution. The raw samples include per-process counters, ambiguous WebKit ownership and incomplete observations. Treat CPU as a percentage of one logical core. Summed RSS can double-count shared pages. Report process footprint separately where available.

Output contains machine and revision metadata, per-trial process samples and raw delivery times, plus a summary for each trial. Exclude interrupted or incomplete pairs and disclose any exclusions.
