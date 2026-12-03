import type { CheckReport } from "./check.js";

interface JsonReport extends CheckReport {
  summary: {
    total: number;
    passed: number;
    failed: number;
  };
}

function summarize(report: CheckReport): JsonReport["summary"] {
  const passed = report.results.filter((result) => result.ok).length;
  return {
    total: report.results.length,
    passed,
    failed: report.results.length - passed,
  };
}

export function printReport(report: CheckReport, json: boolean): void {
  const summary = summarize(report);

  if (json) {
    const output: JsonReport = { ...report, summary };
    console.log(JSON.stringify(output, null, 2));
    return;
  }

  console.log(`API Sentinel — ${summary.total} endpoint${summary.total === 1 ? "" : "s"}`);

  for (const result of report.results) {
    const status = result.statusCode === null ? "NO RESPONSE" : `HTTP ${result.statusCode}`;
    const state = result.ok ? "PASS" : "FAIL";
    const reason = result.error === undefined ? "" : ` — ${result.error}`;
    console.log(`${state}  ${result.name}  ${status}  ${result.latencyMs} ms${reason}`);
  }

  console.log(`\n${summary.passed} passed, ${summary.failed} failed (${report.durationMs} ms total)`);
}
