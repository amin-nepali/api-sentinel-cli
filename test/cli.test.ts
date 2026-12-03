import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

test("CLI prints JSON, hides endpoint details, and exits nonzero on a failed check", async () => {
  const server: Server = createServer((_request: IncomingMessage, response: ServerResponse) => {
    response.writeHead(503);
    response.end("maintenance");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");

  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("Test server did not bind to a TCP port.");
  }

  const baseUrl = `http://127.0.0.1:${address.port}`;
  const configDirectory = await mkdtemp(join(tmpdir(), "api-sentinel-cli-"));
  const configPath = join(configDirectory, "config.yml");
  const cliPath = fileURLToPath(new URL("../src/cli.js", import.meta.url));

  try {
    await writeFile(configPath, `
endpoints:
  - name: private endpoint
    url: ${baseUrl}/health?token=do-not-print
    headers:
      X-Private: do-not-print
`);

    const child = spawn(process.execPath, [cliPath, "--config", configPath, "--json"], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
    });

    const exitCode = await new Promise<number | null>((resolve, reject) => {
      child.once("error", reject);
      child.once("close", (code) => resolve(code));
    });

    assert.equal(exitCode, 1, stderr);
    const report: unknown = JSON.parse(stdout);
    assert.ok(typeof report === "object" && report !== null && "summary" in report);
    assert.deepEqual(report.summary, { total: 1, passed: 0, failed: 1 });
    assert.equal(stdout.includes(baseUrl), false);
    assert.equal(stdout.includes("do-not-print"), false);
  } finally {
    server.closeAllConnections();
    server.close();
    await once(server, "close");
    await rm(configDirectory, { recursive: true, force: true });
  }
});
