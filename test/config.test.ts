import assert from "node:assert/strict";
import test from "node:test";
import { parseConfig } from "../src/config.js";

test("parses defaults, endpoint overrides, and environment-backed headers", () => {
  const previousToken = process.env.API_SENTINEL_TEST_TOKEN;
  process.env.API_SENTINEL_TEST_TOKEN = "test-token";

  try {
    const config = parseConfig(`
concurrency: 2
timeoutMs: 3000
maxLatencyMs: 1000
endpoints:
  - name: health
    url: https://example.com/health
    expectedStatus: [200, 204]
    headers:
      Authorization: "Bearer \${API_SENTINEL_TEST_TOKEN}"
  - name: readiness
    url: http://localhost:3000/ready
    timeoutMs: 700
    maxLatencyMs: 250
`);

    assert.equal(config.concurrency, 2);
    assert.equal(config.endpoints[0]?.timeoutMs, 3000);
    assert.deepEqual(config.endpoints[0]?.expectedStatus, [200, 204]);
    assert.equal(config.endpoints[0]?.headers.Authorization, "Bearer test-token");
    assert.equal(config.endpoints[1]?.timeoutMs, 700);
    assert.equal(config.endpoints[1]?.maxLatencyMs, 250);
  } finally {
    if (previousToken === undefined) {
      delete process.env.API_SENTINEL_TEST_TOKEN;
    } else {
      process.env.API_SENTINEL_TEST_TOKEN = previousToken;
    }
  }
});

test("rejects a missing environment variable instead of sending a placeholder", () => {
  const previousToken = process.env.API_SENTINEL_MISSING_TOKEN;
  delete process.env.API_SENTINEL_MISSING_TOKEN;

  try {
    assert.throws(
      () => parseConfig(`
endpoints:
  - name: protected
    url: https://example.com
    headers:
      Authorization: "Bearer \${API_SENTINEL_MISSING_TOKEN}"
`),
      /references unset environment variable API_SENTINEL_MISSING_TOKEN/,
    );
  } finally {
    if (previousToken !== undefined) {
      process.env.API_SENTINEL_MISSING_TOKEN = previousToken;
    }
  }
});

test("rejects embedded URL credentials and duplicate endpoint names", () => {
  assert.throws(
    () => parseConfig(`
endpoints:
  - name: unsafe
    url: https://user:password@example.com/health
`),
    /must not contain embedded credentials/,
  );

  assert.throws(
    () => parseConfig(`
endpoints:
  - name: Health
    url: https://example.com/one
  - name: health
    url: https://example.com/two
`),
    /is duplicated/,
  );
});
