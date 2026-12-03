import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import test from "node:test";
import { checkAll, checkEndpoint } from "../src/check.js";
import type { ApiConfig, EndpointConfig } from "../src/config.js";

async function withServer(
  handler: (request: IncomingMessage, response: ServerResponse) => void,
  run: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const server: Server = createServer(handler);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");

  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("Test server did not bind to a TCP port.");
  }

  const baseUrl = `http://127.0.0.1:${address.port}`;
  try {
    await run(baseUrl);
  } finally {
    server.closeAllConnections();
    server.close();
    await once(server, "close");
  }
}

function endpoint(url: string, overrides: Partial<EndpointConfig> = {}): EndpointConfig {
  return {
    name: "test endpoint",
    url,
    method: "GET",
    expectedStatus: [200],
    timeoutMs: 1000,
    headers: {},
    ...overrides,
  };
}

test("passes status, body, and latency checks against a local HTTP server", async () => {
  await withServer((_request, response) => {
    response.writeHead(200, { "content-type": "application/json" });
    response.end('{"status":"ok"}');
  }, async (baseUrl) => {
    const result = await checkEndpoint(endpoint(`${baseUrl}/health`, {
      bodyContains: '"status":"ok"',
      maxLatencyMs: 1000,
    }));

    assert.equal(result.ok, true);
    assert.equal(result.statusCode, 200);
    assert.equal(result.error, undefined);
  });
});

test("reports status and body mismatches without exposing the configured URL", async () => {
  await withServer((_request, response) => {
    response.writeHead(503);
    response.end("maintenance");
  }, async (baseUrl) => {
    const url = `${baseUrl}/health?token=do-not-print`;
    const result = await checkEndpoint(endpoint(url, {
      bodyContains: "ready",
    }));

    assert.equal(result.ok, false);
    assert.equal(result.statusCode, 503);
    assert.match(result.error ?? "", /expected HTTP 200, received 503/);
    assert.match(result.error ?? "", /did not contain the configured text/);
    assert.equal(result.error?.includes(url), false);
  });
});

test("returns a failed result when an endpoint exceeds its timeout", async () => {
  await withServer((_request, response) => {
    setTimeout(() => response.end("late"), 100);
  }, async (baseUrl) => {
    const result = await checkEndpoint(endpoint(`${baseUrl}/slow`, {
      timeoutMs: 20,
    }));

    assert.equal(result.ok, false);
    assert.equal(result.statusCode, null);
    assert.match(result.error ?? "", /timed out after 20 ms/);
  });
});

test("fails when endpoint latency exceeds its configured threshold", async () => {
  await withServer((_request, response) => {
    setTimeout(() => response.end("ok"), 40);
  }, async (baseUrl) => {
    const result = await checkEndpoint(endpoint(`${baseUrl}/slow`, {
      maxLatencyMs: 5,
      timeoutMs: 1000,
    }));

    assert.equal(result.ok, false);
    assert.match(result.error ?? "", /latency .* exceeded 5 ms/);
  });
});

test("does not exceed the configured concurrency", async () => {
  let activeRequests = 0;
  let maximumActiveRequests = 0;

  await withServer((_request, response) => {
    activeRequests += 1;
    maximumActiveRequests = Math.max(maximumActiveRequests, activeRequests);
    setTimeout(() => {
      activeRequests -= 1;
      response.end("ok");
    }, 20);
  }, async (baseUrl) => {
    const config: ApiConfig = {
      concurrency: 1,
      endpoints: ["/one", "/two", "/three"].map((path, index) => endpoint(`${baseUrl}${path}`, {
        name: `endpoint ${index + 1}`,
      })),
    };

    const report = await checkAll(config);
    assert.equal(report.results.every((result) => result.ok), true);
    assert.equal(maximumActiveRequests, 1);
  });
});
