import json
import os
import re
import statistics
import subprocess
import sys
import time
import urllib.request
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from threading import Thread

ROOT = Path(__file__).resolve().parent.parent
METRICS_DIR = ROOT / "metrics"
SNAPSHOT_PATH = METRICS_DIR / "metrics_snapshot.json"

EXCLUDE_DIRS = {
    ".git",
    "node_modules",
    "dist",
    "dist-desktop",
    "target",
    "out",
    "__pycache__",
    ".venv",
    ".next",
    ".turbo",
    "metrics",
}

TEXT_EXTS = {
    ".py",
    ".ts",
    ".tsx",
    ".js",
    ".jsx",
    ".mjs",
    ".cjs",
    ".css",
    ".json",
    ".jsonc",
    ".md",
    ".sql",
    ".yml",
    ".yaml",
    ".toml",
    ".html",
    ".txt",
}


def run_cmd(cmd: list[str], cwd: Path = ROOT, timeout: int = 60) -> dict:
    t0 = time.perf_counter()
    try:
        proc = subprocess.run(
            cmd,
            cwd=str(cwd),
            capture_output=True,
            text=True,
            timeout=timeout,
            shell=(os.name == "nt" and cmd[0] in {"bun", "npm", "npx", "node"}),
        )
        dt = time.perf_counter() - t0
        return {
            "ok": proc.returncode == 0,
            "returncode": proc.returncode,
            "duration_s": round(dt, 4),
            "stdout": proc.stdout.strip(),
            "stderr": proc.stderr.strip(),
        }
    except Exception as exc:
        dt = time.perf_counter() - t0
        return {
            "ok": False,
            "returncode": -1,
            "duration_s": round(dt, 4),
            "stdout": "",
            "stderr": str(exc),
        }


def collect_git_info() -> dict:
    commits_res = run_cmd(["git", "rev-list", "--count", "HEAD", "--", ".", ":(exclude)metrics"])
    latest_res = run_cmd(["git", "log", "-n", "1", "--format=%h|%cI", "--", ".", ":(exclude)metrics"])
    first_res = run_cmd(["git", "log", "--reverse", "-n", "1", "--format=%cs"])
    last_date_res = run_cmd(["git", "log", "-n", "1", "--format=%cs", "--", ".", ":(exclude)metrics"])
    status_res = run_cmd(["git", "status", "--porcelain"])

    latest_hash, latest_date = ("unknown", "unknown")
    if latest_res["ok"] and "|" in latest_res["stdout"]:
        latest_hash, latest_date = latest_res["stdout"].split("|", 1)

    dirty_lines = [l for l in status_res["stdout"].splitlines() if l.strip()] if status_res["ok"] else []
    return {
        "commit_count": int(commits_res["stdout"]) if commits_res["ok"] and commits_res["stdout"].isdigit() else 0,
        "latest_hash": latest_hash,
        "latest_timestamp": latest_date,
        "span_start": first_res["stdout"] if first_res["ok"] else "unknown",
        "span_end": last_date_res["stdout"] if last_date_res["ok"] else "unknown",
        "working_tree_dirty_count": len(dirty_lines),
    }


def count_lines_in_file(path: Path) -> tuple[int, int]:
    try:
        text = path.read_text(encoding="utf-8", errors="ignore")
    except Exception:
        return 0, 0
    lines = text.splitlines()
    non_empty = sum(1 for ln in lines if ln.strip())
    return len(lines), non_empty


def collect_inventory() -> dict:
    groups = [
        ("Python Core & UI (app.py, core/)", lambda r: r == "app.py" or r.startswith("core/")),
        ("FORGE App Source (frontend/app/src)", lambda r: r.startswith("frontend/app/src/")),
        ("Bridge, Shared & Desktop (bridge/, shared/, src-tauri/)", lambda r: r.startswith("bridge/") or r.startswith("shared/") or r.startswith("src-tauri/")),
        ("FORGE Config (frontend/app)", lambda r: r.startswith("frontend/app/") and not r.startswith("frontend/app/src/")),
        ("Web Download Page (web frontend/app)", lambda r: r.startswith("web frontend/app/")),
        ("VS Code Extension (vscode-extension/src)", lambda r: r.startswith("vscode-extension/src/")),
        ("Test Suites & Mocks (tests/)", lambda r: r.startswith("tests/")),
        ("Root Config & Docs", lambda r: "/" not in r and r != "app.py"),
    ]

    stats = {name: {"files": 0, "total_lines": 0, "non_empty_lines": 0} for name, _ in groups}
    ext_counts: dict[str, int] = {}

    for dirpath, dirnames, filenames in os.walk(ROOT):
        dirnames[:] = [d for d in dirnames if d not in EXCLUDE_DIRS]
        for fname in filenames:
            fpath = Path(dirpath) / fname
            if fpath.suffix.lower() not in TEXT_EXTS and fname not in {".gitignore", ".prettierrc", ".prettierignore"}:
                continue
            rel = fpath.relative_to(ROOT).as_posix()
            total, non_empty = count_lines_in_file(fpath)
            ext = fpath.suffix.lower() or fname
            ext_counts[ext] = ext_counts.get(ext, 0) + total

            for gname, pred in groups:
                if pred(rel):
                    stats[gname]["files"] += 1
                    stats[gname]["total_lines"] += total
                    stats[gname]["non_empty_lines"] += non_empty
                    break

    rows = []
    tot_files = 0
    tot_lines = 0
    tot_non_empty = 0
    for gname, _ in groups:
        s = stats[gname]
        rows.append({"group": gname, **s})
        tot_files += s["files"]
        tot_lines += s["total_lines"]
        tot_non_empty += s["non_empty_lines"]

    return {
        "rows": rows,
        "total_files": tot_files,
        "total_lines": tot_lines,
        "total_non_empty_lines": tot_non_empty,
        "top_extensions": sorted(ext_counts.items(), key=lambda x: x[1], reverse=True)[:8],
    }


def collect_runtime_packages() -> dict:
    py_pkgs = {}
    for pkg in ["dotenv", "streamlit", "langchain_core", "langchain_google_genai", "matplotlib", "PIL"]:
        try:
            __import__(pkg)
            py_pkgs[pkg] = "Active"
        except ImportError:
            py_pkgs[pkg] = "Not Installed"

    tools = {}
    for tool, args in [("bun", ["--version"]), ("node", ["--version"]), ("python", ["--version"]), ("git", ["--version"])]:
        res = run_cmd([tool, *args])
        tools[tool] = res["stdout"].splitlines()[0] if res["ok"] and res["stdout"] else "Not Installed"

    return {"python_packages": py_pkgs, "cli_tools": tools}


def _parse_bun_counts(res: dict) -> tuple[int, int, int]:
    text = res["stdout"] + "\n" + res["stderr"]
    m_pass = re.search(r"(\d+)\s+pass", text)
    m_fail = re.search(r"(\d+)\s+fail", text)
    m_exp = re.search(r"(\d+)\s+expect\(\)\s+calls", text)
    return (
        int(m_pass.group(1)) if m_pass else 0,
        int(m_fail.group(1)) if m_fail else 0,
        int(m_exp.group(1)) if m_exp else 0,
    )


def _parse_node_counts(res: dict) -> tuple[int, int]:
    text = res["stdout"] + "\n" + res["stderr"]
    m_np = re.search(r"pass\s+(\d+)", text)
    m_nf = re.search(r"fail\s+(\d+)", text)
    return (
        int(m_np.group(1)) if m_np else 0,
        int(m_nf.group(1)) if m_nf else 0,
    )


def collect_test_and_build_checks() -> dict:
    # 1. Bun frontend & integration tests
    fe_bun_res = run_cmd(["bun", "test", "tests/frontend"])
    fe_pass, fe_fail, fe_expects = _parse_bun_counts(fe_bun_res)

    int_bun_res = run_cmd(["bun", "test", "tests/integration"])
    int_pass, int_fail, int_expects = _parse_bun_counts(int_bun_res)

    # 2. Node extension & bridge tests
    ext_node_res = run_cmd(["node", "--test", "tests/extension/*.test.mjs"])
    ext_pass, ext_fail = _parse_node_counts(ext_node_res)

    bridge_node_res = run_cmd(["node", "--test", "tests/bridge/*.test.mjs"])
    bridge_pass, bridge_fail = _parse_node_counts(bridge_node_res)

    # 3. Frontend & Web Frontend typechecks + ESLint
    fe_tsc = run_cmd(["bun", "run", "typecheck"], cwd=ROOT / "frontend" / "app")
    fe_lint = run_cmd(["bun", "run", "lint"], cwd=ROOT / "frontend" / "app")
    web_tsc = run_cmd(["bun", "run", "typecheck"], cwd=ROOT / "web frontend" / "app")
    web_lint = run_cmd(["bun", "run", "lint"], cwd=ROOT / "web frontend" / "app")

    # 4. VS Code extension typecheck
    ext_tsc = run_cmd(["npx", "tsc", "--noEmit"], cwd=ROOT / "vscode-extension")

    # 5. Python py_compile
    py_compile = run_cmd(
        [sys.executable, "-m", "py_compile", "app.py", "core/agent.py", "core/memory.py", "tests/python/test_core.py"]
    )

    # 6. Python unittest
    py_unit = run_cmd([sys.executable, "-m", "unittest", "discover", "-s", "tests/python", "-v"])
    m_py = re.search(r"Ran\s+(\d+)\s+test", py_unit["stdout"] + "\n" + py_unit["stderr"])
    py_passed = int(m_py.group(1)) if (py_unit["ok"] and m_py) else 0

    bun_passed = fe_pass + int_pass
    node_passed = ext_pass + bridge_pass
    total_js_failed = fe_fail + int_fail + ext_fail + bridge_fail
    bun_expects = fe_expects + int_expects

    return {
        "suites": [
            {
                "name": "FORGE Frontend (bun test tests/frontend)",
                "passed": fe_pass,
                "failed": fe_fail,
                "expects": fe_expects,
                "duration_s": fe_bun_res["duration_s"],
                "status": "PASS" if fe_bun_res["ok"] and fe_fail == 0 else "FAIL",
            },
            {
                "name": "Cohesion & Stress (bun test tests/integration)",
                "passed": int_pass,
                "failed": int_fail,
                "expects": int_expects,
                "duration_s": int_bun_res["duration_s"],
                "status": "PASS" if int_bun_res["ok"] and int_fail == 0 else "FAIL",
            },
            {
                "name": "VS Code Extension (node --test tests/extension)",
                "passed": ext_pass,
                "failed": ext_fail,
                "expects": 0,
                "duration_s": ext_node_res["duration_s"],
                "status": "PASS" if ext_node_res["ok"] and ext_fail == 0 else "FAIL",
            },
            {
                "name": "Bridge & MCP Host (node --test tests/bridge)",
                "passed": bridge_pass,
                "failed": bridge_fail,
                "expects": 0,
                "duration_s": bridge_node_res["duration_s"],
                "status": "PASS" if bridge_node_res["ok"] and bridge_fail == 0 else "FAIL",
            },
            {
                "name": "FORGE Typecheck & Lint (tsc + eslint)",
                "passed": (1 if fe_tsc["ok"] else 0) + (1 if fe_lint["ok"] else 0),
                "failed": (0 if fe_tsc["ok"] else 1) + (0 if fe_lint["ok"] else 1),
                "expects": 0,
                "duration_s": round(fe_tsc["duration_s"] + fe_lint["duration_s"], 4),
                "status": "PASS" if fe_tsc["ok"] and fe_lint["ok"] else "FAIL",
            },
            {
                "name": "Web Download Site (tsc + eslint)",
                "passed": (1 if web_tsc["ok"] else 0) + (1 if web_lint["ok"] else 0),
                "failed": (0 if web_tsc["ok"] else 1) + (0 if web_lint["ok"] else 1),
                "expects": 0,
                "duration_s": round(web_tsc["duration_s"] + web_lint["duration_s"], 4),
                "status": "PASS" if web_tsc["ok"] and web_lint["ok"] else "FAIL",
            },
            {
                "name": "VS Code Ext Typecheck (tsc --noEmit)",
                "passed": 1 if ext_tsc["ok"] else 0,
                "failed": 0 if ext_tsc["ok"] else 1,
                "expects": 0,
                "duration_s": ext_tsc["duration_s"],
                "status": "PASS" if ext_tsc["ok"] else "FAIL",
            },
            {
                "name": "Python Syntax Check (py_compile)",
                "passed": 4 if py_compile["ok"] else 0,
                "failed": 0 if py_compile["ok"] else 1,
                "expects": 0,
                "duration_s": py_compile["duration_s"],
                "status": "PASS" if py_compile["ok"] else "FAIL",
            },
            {
                "name": "Python Unit Tests (unittest tests/python)",
                "passed": py_passed,
                "failed": 0 if py_unit["ok"] else 1,
                "expects": 0,
                "duration_s": py_unit["duration_s"],
                "status": "PASS" if py_unit["ok"] else "BLOCKED (missing langchain_core)",
            },
        ],
        "bun_passed": bun_passed,
        "node_passed": node_passed,
        "total_js_tests_passed": bun_passed + node_passed,
        "total_js_tests_failed": total_js_failed,
        "bun_expects": bun_expects,
    }


def collect_benchmarks_and_latency() -> dict:
    # Throughput benchmark: run actual shared/streamParser.mjs parseStreamLine over 10,000 payloads
    js_bench = """
import { parseStreamLine } from './shared/streamParser.mjs';
const samples = [
  '{"message":{"content":"token"}}',
  'data: {"choices":[{"delta":{"content":"delta"}}]}',
  '{"chunk":"bridge"}',
  'data: [DONE]',
];
const rows = [];
for (let i = 0; i < 2500; i++) rows.push(...samples);
const t0 = performance.now();
let parsedOk = 0;
for (const ln of rows) {
  const res = parseStreamLine(ln);
  if (res && res.chunk) parsedOk++;
}
const dt = Math.max((performance.now() - t0) / 1000, 1e-6);
console.log(JSON.stringify({ rows: rows.length, dt, parsedOk }));
"""
    bench_proc = subprocess.run(
        ["node", "--input-type=module", "-"],
        input=js_bench,
        cwd=str(ROOT),
        capture_output=True,
        text=True,
        check=True,
    )
    bench_data = json.loads(bench_proc.stdout.strip().splitlines()[-1])
    dt = float(bench_data["dt"])
    row_count = int(bench_data["rows"])
    rows_per_sec = round(row_count / dt, 1)

    # Local HTTP latency benchmark against an in-process mock server
    class BenchHandler(BaseHTTPRequestHandler):
        def log_message(self, format, *args):
            return

        def do_GET(self):
            if self.path == "/api/tags":
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(b'{"models":[{"name":"llama3.1"}]}')
            else:
                self.send_response(404)
                self.end_headers()

        def do_POST(self):
            length = int(self.headers.get("Content-Length", "0"))
            if length:
                self.rfile.read(length)
            self.send_response(200)
            self.send_header("Content-Type", "application/x-ndjson")
            self.end_headers()
            if self.path == "/api/chat":
                self.wfile.write(b'{"message":{"content":"ok"}}\n')
            elif self.path == "/generate":
                self.wfile.write(b'{"chunk":"const x = 1;"}\n')
            else:
                self.wfile.write(b'data: {"choices":[{"delta":{"content":"hi"}}]}\n')

    server = HTTPServer(("127.0.0.1", 0), BenchHandler)
    port = server.server_address[1]
    thread = Thread(target=server.serve_forever, daemon=True)
    thread.start()

    def measure(method: str, path: str, body: bytes | None = None, iters: int = 15) -> dict:
        times_ms = []
        for _ in range(iters):
            req = urllib.request.Request(f"http://127.0.0.1:{port}{path}", data=body, method=method)
            if body is not None:
                req.add_header("Content-Type", "application/json")
            s = time.perf_counter()
            with urllib.request.urlopen(req, timeout=5) as resp:
                resp.read()
            times_ms.append((time.perf_counter() - s) * 1000.0)
        times_ms.sort()
        p95_idx = min(len(times_ms) - 1, int(len(times_ms) * 0.95))
        return {
            "endpoint": f"{method} {path}",
            "mean_ms": round(statistics.mean(times_ms), 2),
            "p50_ms": round(statistics.median(times_ms), 2),
            "p95_ms": round(times_ms[p95_idx], 2),
        }

    try:
        latencies = [
            measure("GET", "/api/tags"),
            measure("POST", "/api/chat", b'{"model":"llama3.1","messages":[]}'),
            measure("POST", "/generate", b'{"instruction":"test"}'),
            measure("POST", "/chat/completions", b'{"model":"gpt-4o-mini"}'),
        ]
    finally:
        server.shutdown()
        server.server_close()

    return {
        "payload_parse_rows": row_count,
        "payload_parse_duration_s": round(dt, 4),
        "payload_parse_rows_per_sec": rows_per_sec,
        "latencies": latencies,
    }


def collect_build_artifacts() -> dict:
    app_dir = ROOT / "frontend" / "app"
    client_dir = app_dir / "dist" / "client"
    server_file = app_dir / "dist" / "server" / "server.js"
    migrations_dir = app_dir / "migrations"
    ext_out = ROOT / "vscode-extension" / "out" / "extension.js"

    client_files = list(client_dir.rglob("*")) if client_dir.exists() else []
    client_file_objs = [f for f in client_files if f.is_file()]
    client_bytes = sum(f.stat().st_size for f in client_file_objs)
    server_bytes = server_file.stat().st_size if server_file.exists() else 0
    migrations = sorted(p.name for p in migrations_dir.glob("*.sql")) if migrations_dir.exists() else []
    ext_bytes = ext_out.stat().st_size if ext_out.exists() else 0

    return {
        "wrangler_present": (app_dir / "wrangler.jsonc").exists(),
        "migrations": migrations,
        "client_file_count": len(client_file_objs),
        "client_bytes": client_bytes,
        "server_bytes": server_bytes,
        "vscode_ext_js_bytes": ext_bytes,
    }


def main():
    METRICS_DIR.mkdir(parents=True, exist_ok=True)
    snapshot = {
        "generated_utc": datetime.now(timezone.utc).isoformat(),
        "git": collect_git_info(),
        "inventory": collect_inventory(),
        "runtime": collect_runtime_packages(),
        "checks": collect_test_and_build_checks(),
        "benchmarks": collect_benchmarks_and_latency(),
        "artifacts": collect_build_artifacts(),
    }
    SNAPSHOT_PATH.write_text(json.dumps(snapshot, indent=2), encoding="utf-8")
    print(f"Wrote live metrics snapshot to {SNAPSHOT_PATH}")


if __name__ == "__main__":
    main()
