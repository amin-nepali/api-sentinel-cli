import { parse } from "yaml";

const DEFAULT_CONCURRENCY = 5;
const DEFAULT_TIMEOUT_MS = 5_000;
const MAX_CONCURRENCY = 100;
const MAX_TIMEOUT_MS = 120_000;

export interface EndpointConfig {
  name: string;
  url: string;
  method: string;
  expectedStatus: number[];
  timeoutMs: number;
  maxLatencyMs?: number;
  bodyContains?: string;
  headers: Record<string, string>;
  body?: string;
}

export interface ApiConfig {
  concurrency: number;
  endpoints: EndpointConfig[];
}

function asRecord(value: unknown, location: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`${location} must be an object.`);
  }

  return value as Record<string, unknown>;
}

function positiveInteger(value: unknown, location: string, maximum: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > maximum) {
    throw new Error(`${location} must be an integer between 1 and ${maximum}.`);
  }

  return value;
}

function requiredString(value: unknown, location: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`${location} must be a non-empty string.`);
  }

  return value.trim();
}

function resolveHeaderValue(value: string, endpointName: string, headerName: string): string {
  return value.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_placeholder, variableName: string) => {
    const secret = process.env[variableName];
    if (secret === undefined || secret.length === 0) {
      throw new Error(
        `Endpoint "${endpointName}" header "${headerName}" references unset environment variable ${variableName}.`,
      );
    }

    return secret;
  });
}

function parseHeaders(value: unknown, endpointName: string): Record<string, string> {
  if (value === undefined) {
    return {};
  }

  const headersRecord = asRecord(value, `Endpoint "${endpointName}" headers`);
  const headers: Record<string, string> = {};

  for (const [name, rawValue] of Object.entries(headersRecord)) {
    if (typeof rawValue !== "string") {
      throw new Error(`Endpoint "${endpointName}" header "${name}" must be a string.`);
    }

    headers[name] = resolveHeaderValue(rawValue, endpointName, name);
  }

  return headers;
}

function parseExpectedStatus(value: unknown, endpointName: string): number[] {
  if (value === undefined) {
    return [200];
  }

  if (!Array.isArray(value) || value.length === 0) {
    throw new Error(`Endpoint "${endpointName}" expectedStatus must be a non-empty array of HTTP status codes.`);
  }

  return value.map((status, index) => {
    if (typeof status !== "number" || !Number.isInteger(status) || status < 100 || status > 599) {
      throw new Error(`Endpoint "${endpointName}" expectedStatus[${index}] must be an HTTP status code from 100 to 599.`);
    }

    return status;
  });
}

function parseEndpoint(value: unknown, index: number, defaults: {
  timeoutMs: number;
  maxLatencyMs?: number;
}): EndpointConfig {
  const location = `endpoints[${index}]`;
  const record = asRecord(value, location);
  const name = requiredString(record.name, `${location}.name`);
  const url = requiredString(record.url, `Endpoint "${name}" url`);
  let parsedUrl: URL;

  try {
    parsedUrl = new URL(url);
  } catch {
    throw new Error(`Endpoint "${name}" url must be a valid HTTP or HTTPS URL.`);
  }

  if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
    throw new Error(`Endpoint "${name}" url must use HTTP or HTTPS.`);
  }
  if (parsedUrl.username.length > 0 || parsedUrl.password.length > 0) {
    throw new Error(`Endpoint "${name}" url must not contain embedded credentials; use environment-backed headers instead.`);
  }

  const method = record.method === undefined ? "GET" : requiredString(record.method, `Endpoint "${name}" method`).toUpperCase();
  const allowedMethods = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"]);
  if (!allowedMethods.has(method)) {
    throw new Error(`Endpoint "${name}" method must be GET, HEAD, POST, PUT, PATCH, or DELETE.`);
  }

  let body: string | undefined;
  if (record.body !== undefined) {
    if (typeof record.body !== "string") {
      throw new Error(`Endpoint "${name}" body must be a string.`);
    }
    if (method === "GET" || method === "HEAD") {
      throw new Error(`Endpoint "${name}" cannot use a request body with ${method}.`);
    }
    body = record.body;
  }

  const timeoutMs = record.timeoutMs === undefined
    ? defaults.timeoutMs
    : positiveInteger(record.timeoutMs, `Endpoint "${name}" timeoutMs`, MAX_TIMEOUT_MS);
  const rawMaxLatency = record.maxLatencyMs === undefined ? defaults.maxLatencyMs : record.maxLatencyMs;
  const maxLatencyMs = rawMaxLatency === undefined
    ? undefined
    : positiveInteger(rawMaxLatency, `Endpoint "${name}" maxLatencyMs`, MAX_TIMEOUT_MS);
  const bodyContains = record.bodyContains === undefined
    ? undefined
    : requiredString(record.bodyContains, `Endpoint "${name}" bodyContains`);
  const endpoint: EndpointConfig = {
    name,
    url,
    method,
    expectedStatus: parseExpectedStatus(record.expectedStatus, name),
    timeoutMs,
    headers: parseHeaders(record.headers, name),
  };

  if (maxLatencyMs !== undefined) {
    endpoint.maxLatencyMs = maxLatencyMs;
  }
  if (bodyContains !== undefined) {
    endpoint.bodyContains = bodyContains;
  }
  if (body !== undefined) {
    endpoint.body = body;
  }

  return endpoint;
}

export function parseConfig(source: string): ApiConfig {
  let parsed: unknown;
  try {
    parsed = parse(source, { uniqueKeys: true });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`Invalid YAML configuration: ${detail}`);
  }

  const root = asRecord(parsed, "Configuration");
  const concurrency = root.concurrency === undefined
    ? DEFAULT_CONCURRENCY
    : positiveInteger(root.concurrency, "concurrency", MAX_CONCURRENCY);
  const timeoutMs = root.timeoutMs === undefined
    ? DEFAULT_TIMEOUT_MS
    : positiveInteger(root.timeoutMs, "timeoutMs", MAX_TIMEOUT_MS);
  const maxLatencyMs = root.maxLatencyMs === undefined
    ? undefined
    : positiveInteger(root.maxLatencyMs, "maxLatencyMs", MAX_TIMEOUT_MS);

  if (!Array.isArray(root.endpoints) || root.endpoints.length === 0) {
    throw new Error("endpoints must be a non-empty array.");
  }

  const endpoints = root.endpoints.map((endpoint, index) => parseEndpoint(endpoint, index, {
    timeoutMs,
    ...(maxLatencyMs === undefined ? {} : { maxLatencyMs }),
  }));
  const names = new Set<string>();

  for (const endpoint of endpoints) {
    const normalizedName = endpoint.name.toLowerCase();
    if (names.has(normalizedName)) {
      throw new Error(`Endpoint name "${endpoint.name}" is duplicated.`);
    }
    names.add(normalizedName);
  }

  return { concurrency, endpoints };
}
