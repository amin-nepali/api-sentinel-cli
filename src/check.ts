import { performance } from "node:perf_hooks";
import type { ApiConfig, EndpointConfig } from "./config.js";

const MAX_RESPONSE_BYTES = 1_048_576;

function safeRequestError(error: unknown, endpointUrl: string): string {
  const detail = error instanceof Error ? error.message : String(error);
  const sanitized = detail.replace(/https?:\/\/[^\s"'<>]+/gi, "[endpoint]");
  return sanitized.replaceAll(new URL(endpointUrl).origin, "[endpoint]");
}

export interface CheckResult {
  name: string;
  ok: boolean;
  statusCode: number | null;
  latencyMs: number;
  error?: string;
}

export interface CheckReport {
  checkedAt: string;
  durationMs: number;
  results: CheckResult[];
}

async function responseContains(response: Response, expected: string): Promise<boolean> {
  if (response.body === null) {
    return false;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytesScanned = 0;
  let remainder = "";

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        return (remainder + decoder.decode()).includes(expected);
      }

      const remainingBytes = MAX_RESPONSE_BYTES - bytesScanned;
      const chunk = value.subarray(0, Math.min(value.byteLength, remainingBytes));
      bytesScanned += chunk.byteLength;
      const text = remainder + decoder.decode(chunk, { stream: bytesScanned < MAX_RESPONSE_BYTES });

      if (text.includes(expected)) {
        await reader.cancel();
        return true;
      }

      if (bytesScanned >= MAX_RESPONSE_BYTES) {
        await reader.cancel();
        return false;
      }

      remainder = expected.length > 1 ? text.slice(-(expected.length - 1)) : "";
    }
  } finally {
    reader.releaseLock();
  }
}

export async function checkEndpoint(endpoint: EndpointConfig): Promise<CheckResult> {
  const startedAt = performance.now();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), endpoint.timeoutMs);

  try {
    const init: RequestInit = {
      method: endpoint.method,
      headers: endpoint.headers,
      signal: controller.signal,
    };
    if (endpoint.body !== undefined) {
      init.body = endpoint.body;
    }

    const response = await fetch(endpoint.url, init);
    const errors: string[] = [];

    if (!endpoint.expectedStatus.includes(response.status)) {
      errors.push(`expected HTTP ${endpoint.expectedStatus.join(" or ")}, received ${response.status}`);
    }
    if (endpoint.bodyContains !== undefined && !(await responseContains(response, endpoint.bodyContains))) {
      errors.push(`response did not contain the configured text within the first ${MAX_RESPONSE_BYTES} bytes`);
    } else if (endpoint.bodyContains === undefined && response.body !== null) {
      await response.body.cancel();
    }

    const latencyMs = Math.round((performance.now() - startedAt) * 10) / 10;
    if (endpoint.maxLatencyMs !== undefined && latencyMs > endpoint.maxLatencyMs) {
      errors.push(`latency ${latencyMs} ms exceeded ${endpoint.maxLatencyMs} ms`);
    }

    return {
      name: endpoint.name,
      ok: errors.length === 0,
      statusCode: response.status,
      latencyMs,
      ...(errors.length === 0 ? {} : { error: errors.join("; ") }),
    };
  } catch (error) {
    const latencyMs = Math.round((performance.now() - startedAt) * 10) / 10;
    const errorMessage = controller.signal.aborted
      ? `request timed out after ${endpoint.timeoutMs} ms`
      : `request failed: ${safeRequestError(error, endpoint.url)}`;

    return {
      name: endpoint.name,
      ok: false,
      statusCode: null,
      latencyMs,
      error: errorMessage,
    };
  } finally {
    clearTimeout(timeout);
  }
}

export async function checkAll(config: ApiConfig): Promise<CheckReport> {
  const startedAt = performance.now();
  const results: CheckResult[] = new Array(config.endpoints.length);
  let nextIndex = 0;

  async function worker(): Promise<void> {
    while (nextIndex < config.endpoints.length) {
      const index = nextIndex;
      nextIndex += 1;
      const endpoint = config.endpoints[index];
      if (endpoint !== undefined) {
        results[index] = await checkEndpoint(endpoint);
      }
    }
  }

  const workerCount = Math.min(config.concurrency, config.endpoints.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  return {
    checkedAt: new Date().toISOString(),
    durationMs: Math.round((performance.now() - startedAt) * 10) / 10,
    results,
  };
}
