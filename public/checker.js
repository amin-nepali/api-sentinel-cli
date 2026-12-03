const MAX_URL_LENGTH = 2048;
const MAX_TIMEOUT_MS = 15_000;
const MAX_RESPONSE_BYTES = 64 * 1024;
const LOCAL_HOST_SUFFIXES = [
  ".localhost",
  ".local",
  ".internal",
  ".test",
  ".invalid",
  ".example",
  ".nip.io",
  ".sslip.io",
  ".localtest.me",
];

export function parseWebCheckInput(input) {
  const rawUrl = typeof input.url === "string" ? input.url.trim() : "";
  if (rawUrl.length === 0 || rawUrl.length > MAX_URL_LENGTH) {
    throw new Error(`Enter an HTTPS URL no longer than ${MAX_URL_LENGTH} characters.`);
  }

  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error("Enter a valid HTTPS URL.");
  }

  if (url.protocol !== "https:") {
    throw new Error("The web checker only supports HTTPS endpoints.");
  }
  if (url.username.length > 0 || url.password.length > 0) {
    throw new Error("Do not put credentials in the URL.");
  }

  const hostname = url.hostname.toLowerCase().replace(/\.$/, "");
  const isIpLiteral = hostname.startsWith("[") || /^(?:\d{1,3}\.){3}\d{1,3}$/.test(hostname);
  const isLocalHost = hostname === "localhost"
    || !hostname.includes(".")
    || LOCAL_HOST_SUFFIXES.some((suffix) => hostname.endsWith(suffix));

  if (isIpLiteral || isLocalHost) {
    throw new Error("Use an external HTTPS hostname; local and IP-literal hosts are not allowed.");
  }

  const method = typeof input.method === "string" ? input.method.toUpperCase() : "";
  if (method !== "GET" && method !== "HEAD") {
    throw new Error("The web checker supports GET and HEAD requests only.");
  }

  const expectedStatus = Number(input.expectedStatus);
  if (!Number.isInteger(expectedStatus) || expectedStatus < 100 || expectedStatus > 599) {
    throw new Error("Expected status must be an HTTP status code from 100 to 599.");
  }

  const timeoutMs = Number(input.timeoutMs);
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > MAX_TIMEOUT_MS) {
    throw new Error(`Timeout must be between 1000 and ${MAX_TIMEOUT_MS} milliseconds.`);
  }

  url.hash = "";
  return {
    url: url.href,
    method,
    expectedStatus,
    timeoutMs,
  };
}

async function discardResponseBody(response) {
  if (response.body === null) {
    return;
  }

  const reader = response.body.getReader();
  let bytesRead = 0;

  try {
    while (bytesRead < MAX_RESPONSE_BYTES) {
      const { done, value } = await reader.read();
      if (done) {
        return;
      }

      bytesRead += value.byteLength;
    }

    await reader.cancel();
  } finally {
    reader.releaseLock();
  }
}

export async function checkWebEndpoint(input, fetchFunction = globalThis.fetch) {
  const options = parseWebCheckInput(input);
  const controller = new AbortController();
  const startedAt = performance.now();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs);

  try {
    const response = await fetchFunction(options.url, {
      method: options.method,
      mode: "cors",
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
      referrerPolicy: "no-referrer",
      signal: controller.signal,
    });
    await discardResponseBody(response);
    const statusCode = response.status;
    const latencyMs = Math.round((performance.now() - startedAt) * 10) / 10;

    const ok = statusCode === options.expectedStatus;
    return {
      ok,
      statusCode,
      latencyMs,
      message: ok
        ? `HTTP ${statusCode} in ${latencyMs} ms`
        : `Expected HTTP ${options.expectedStatus}, received ${statusCode} (${latencyMs} ms)`,
    };
  } catch (error) {
    const latencyMs = Math.round((performance.now() - startedAt) * 10) / 10;
    const message = controller.signal.aborted
      ? `Request timed out after ${options.timeoutMs} ms.`
      : error instanceof TypeError
        ? "Request failed or was blocked by CORS. Check connectivity and the API's CORS settings."
        : "Request failed. Check the URL and try again.";

    return {
      ok: false,
      statusCode: null,
      latencyMs,
      message,
    };
  } finally {
    clearTimeout(timeout);
  }
}

function initializeWebChecker() {
  const form = document.querySelector("#checker-form");
  const submitButton = document.querySelector("#checker-form button[type='submit']");
  const resultElement = document.querySelector("#checker-result");

  if (!(form instanceof HTMLFormElement)
    || !(submitButton instanceof HTMLButtonElement)
    || !(resultElement instanceof HTMLElement)) {
    throw new Error("Web checker form is missing required elements.");
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    submitButton.disabled = true;
    resultElement.dataset.state = "running";
    resultElement.textContent = "Checking endpoint…";

    const formData = new FormData(form);
    try {
      const result = await checkWebEndpoint({
        url: formData.get("url"),
        method: formData.get("method"),
        expectedStatus: formData.get("expectedStatus"),
        timeoutMs: formData.get("timeoutMs"),
      });
      resultElement.dataset.state = result.ok ? "success" : "error";
      resultElement.textContent = `${result.ok ? "PASS" : "FAIL"} · ${result.message}`;
    } catch (error) {
      resultElement.dataset.state = "error";
      resultElement.textContent = error instanceof Error ? error.message : "Invalid endpoint settings.";
    } finally {
      submitButton.disabled = false;
    }
  });
}

if (typeof document !== "undefined") {
  initializeWebChecker();
}
