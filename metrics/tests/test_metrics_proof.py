import json
import os
import re
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent
METRICS_DIR = ROOT / "metrics"
SNAPSHOT_PATH = METRICS_DIR / "metrics_snapshot.json"
PDF_PATH = METRICS_DIR / "FORGE_Metrics_Report.pdf"


class TestMetricsProof(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.snapshot = json.loads(SNAPSHOT_PATH.read_text(encoding="utf-8"))

    def test_snapshot_schema_and_git_legitimacy(self):
        for key in ("generated_utc", "git", "inventory", "runtime", "checks", "benchmarks", "artifacts"):
            self.assertIn(key, self.snapshot)

        count_proc = subprocess.run(
            ["git", "rev-list", "--count", "HEAD", "--", ".", ":(exclude)metrics"],
            cwd=str(ROOT),
            capture_output=True,
            text=True,
            check=True,
        )
        hash_proc = subprocess.run(
            ["git", "log", "-n", "1", "--format=%h", "--", ".", ":(exclude)metrics"],
            cwd=str(ROOT),
            capture_output=True,
            text=True,
            check=True,
        )
        self.assertGreater(self.snapshot["git"]["commit_count"], 0)
        self.assertLessEqual(self.snapshot["git"]["commit_count"], int(count_proc.stdout.strip()))
        latest_hash = self.snapshot["git"]["latest_hash"]
        self.assertRegex(latest_hash, r"^[0-9a-f]{7,}$")
        subprocess.run(
            ["git", "merge-base", "--is-ancestor", latest_hash, "HEAD"],
            cwd=str(ROOT),
            check=True,
        )

    def test_inventory_totals_match_rows(self):
        inv = self.snapshot["inventory"]
        self.assertEqual(sum(r["files"] for r in inv["rows"]), inv["total_files"])
        self.assertEqual(sum(r["total_lines"] for r in inv["rows"]), inv["total_lines"])
        self.assertEqual(sum(r["non_empty_lines"] for r in inv["rows"]), inv["total_non_empty_lines"])
        self.assertGreater(inv["total_lines"], 0)

    def test_js_ts_tests_and_typechecks_match_live_runs(self):
        chk = self.snapshot["checks"]
        self.assertGreaterEqual(chk["total_js_tests_passed"], 50)
        self.assertEqual(chk["total_js_tests_failed"], 0)

        live_total = 0
        for suite_dir in ("tests/frontend", "tests/integration"):
            bun_res = subprocess.run(
                ["bun", "test", suite_dir],
                cwd=str(ROOT),
                capture_output=True,
                text=True,
                shell=(os.name == "nt"),
            )
            self.assertEqual(bun_res.returncode, 0, bun_res.stderr)
            m = re.search(r"(\d+)\s+pass", bun_res.stdout + "\n" + bun_res.stderr)
            self.assertIsNotNone(m)
            live_total += int(m.group(1))

        for node_glob in ("tests/extension/*.test.mjs", "tests/bridge/*.test.mjs"):
            node_res = subprocess.run(
                ["node", "--test", node_glob],
                cwd=str(ROOT),
                capture_output=True,
                text=True,
                shell=(os.name == "nt"),
            )
            self.assertEqual(node_res.returncode, 0, node_res.stderr)
            m = re.search(r"pass\s+(\d+)", node_res.stdout + "\n" + node_res.stderr)
            self.assertIsNotNone(m)
            live_total += int(m.group(1))

        self.assertEqual(chk["total_js_tests_passed"], live_total)

    def test_benchmarks_and_artifacts_are_valid(self):
        bench = self.snapshot["benchmarks"]
        self.assertEqual(bench["payload_parse_rows"], 10000)
        self.assertGreater(bench["payload_parse_rows_per_sec"], 10000)
        self.assertGreaterEqual(len(bench["latencies"]), 4)
        for lat in bench["latencies"]:
            self.assertGreater(lat["mean_ms"], 0)
            self.assertGreater(lat["p95_ms"], 0)

        art = self.snapshot["artifacts"]
        self.assertTrue(art["wrangler_present"])
        self.assertGreater(art["client_file_count"], 0)
        self.assertGreater(art["client_bytes"], 0)
        self.assertGreater(art["server_bytes"], 0)
        self.assertGreater(art["vscode_ext_js_bytes"], 0)

    def test_pdf_report_exists_and_is_valid_pdf(self):
        self.assertTrue(PDF_PATH.exists(), "PDF report must be generated before running proof tests")
        data = PDF_PATH.read_bytes()
        self.assertGreater(len(data), 5000)
        self.assertTrue(data.startswith(b"%PDF-"))
        self.assertGreaterEqual(PDF_PATH.stat().st_mtime + 1.0, SNAPSHOT_PATH.stat().st_mtime)


if __name__ == "__main__":
    unittest.main()
