import assert from "node:assert/strict";
import test from "node:test";
import { checkWebEndpoint, parseWebCheckInput } from "../public/checker.js";

const validInput = {
  url: "https://api.example.com/health",
  method: "GET",
  expectedStatus: "200",
  timeoutMs: "1000",
};

test("normalizes HTTPS checks and rejects unsafe URL forms and methods", () => {
  assert.deepEqual(parseWebCheckInput({
    ...validInput,
    url: " https://api.example.com/health#section ",
  }), {
    url: "https://api.example.com/health",
    method: "GET",
    expectedStatus: 200,
    timeoutMs: 1000,
  });

  for (const url of [
    "http://api.example.com/health",
    "https://localhost/health",
    "https://127.0.0.1/health",
    "https://[::1]/health",
    "https://service.internal/health",
    "https://user:password@api.example.com/health",
  ]) {
    assert.throws(() => parseWebCheckInput({ ...validInput, url }));
  }

  assert.throws(() => parseWebCheckInput({ ...validInput, method: "POST" }), /GET and HEAD/);
});

test("sends a direct CORS request without credentials or custom headers", async () => {
  let requestUrl = "";
  let requestOptions;
  const result = await checkWebEndpoint(validInput, async (url, options) => {
    requestUrl = url;
    requestOptions = options;
    return new Response("health", { status: 200 });
  });

  assert.equal(result.ok, true);
  assert.equal(result.statusCode, 200);
  assert.equal(requestUrl, validInput.url);
  assert.equal(requestOptions.method, "GET");
  assert.equal(requestOptions.mode, "cors");
  assert.equal(requestOptions.credentials, "omit");
  assert.equal(requestOptions.redirect, "error");
  assert.equal(requestOptions.referrerPolicy, "no-referrer");
  assert.equal("headers" in requestOptions, false);
  assert.equal("body" in requestOptions, false);
  assert.equal(requestOptions.signal.aborted, false);
});

test("reports status mismatches and request timeouts", async () => {
  const mismatch = await checkWebEndpoint(validInput, async () => new Response(null, { status: 503 }));
  assert.equal(mismatch.ok, false);
  assert.match(mismatch.message, /Expected HTTP 200, received 503/);

  const timeout = await checkWebEndpoint(validInput, (_url, options) => new Promise((_resolve, reject) => {
    options.signal.addEventListener("abort", () => {
      reject(new DOMException("Aborted", "AbortError"));
    }, { once: true });
  }));
  assert.equal(timeout.ok, false);
  assert.match(timeout.message, /timed out after 1000 ms/);
});
