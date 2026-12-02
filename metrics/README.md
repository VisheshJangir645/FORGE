# Project Metrics & Reproducible Verification

This directory contains the reproducible metrics pipeline, PDF report generator, and proof tests for **FORGE**.

## Files

- `collect_metrics.py` — Walks the codebase, runs live test suites & typechecks (`bun test`, `node --test`, `tsc --noEmit`, `py_compile`, `unittest`), executes streaming/HTTP latency benchmarks, inspects build artifacts, and writes `metrics_snapshot.json`.
- `generate_pdf.py` — Reads `metrics_snapshot.json` and renders `FORGE_Metrics_Report.pdf`.
- `tests/test_metrics_proof.py` — Proof test suite that independently re-verifies git metadata, inventory math, live test execution, benchmark sanity, build artifacts, and PDF validity.
- `metrics_snapshot.json` — Latest captured metrics snapshot.
- `FORGE_Metrics_Report.pdf` — Generated multi-page PDF report.

## How to Generate & Verify Each Metric

1. **Collect live metrics from code, tests, and benchmarks:**
   ```bash
   python metrics/collect_metrics.py
   ```
   This updates `metrics/metrics_snapshot.json` with:
   - **Git & Inventory:** `git rev-list`, `git log`, file counts, total & non-empty lines per module.
   - **Test & Typecheck Results:** Live runs of `bun test tests/frontend`, `node --test tests/extension/streamParser.test.mjs`, `tsc --noEmit` (FORGE & VS Code extension), `py_compile`, and `tests/python/test_core.py`.
   - **Throughput & Latency:** 10,000-line NDJSON/SSE parse throughput and 15-iteration local HTTP latency (Mean, p50, p95).
   - **Build Artifacts:** `frontend/app/dist/client`, `dist/server/server.js`, and `vscode-extension/out/extension.js` sizes.

2. **Generate the PDF report:**
   ```bash
   python metrics/generate_pdf.py
   ```

3. **Run the metrics proof tests (verifies every metric against live state):**
   ```bash
   python -m unittest discover -s metrics/tests -v
   ```
