# API Sentinel CLI

A small, dependency-light command-line tool for checking HTTP endpoints before deployment or in CI. It verifies status codes, response-body text, and latency thresholds, and returns a failing exit code when any check fails.

## Features

- Check multiple endpoints concurrently from one YAML file.
- Configure HTTP methods, headers, expected status codes, response text, timeouts, and latency limits.
- Expand `${ENV_VAR}` references in header values so credentials stay out of config files.
- Print concise terminal results or machine-readable JSON.
- Use the static web checker for one-off HTTPS GET/HEAD status checks from a browser.
- Use in CI with exit code `0` for all checks passing, `1` for failed endpoint checks, and `2` for invalid arguments or configuration.
- Send requests only to the URLs you configure; no account, telemetry, or hosted service is required.

## Requirements

- Node.js 20 or newer
- npm

## Install

```powershell
git clone https://github.com/amin-nepali/api-sentinel-cli.git
cd api-sentinel-cli
npm install
npm run build
npm link
```

To run without installing the command globally, run the compiled entry point directly:

```powershell
node .\dist\src\cli.js --config .\api-sentinel.yml
```

## Configure

Copy the example configuration and edit it:

```powershell
Copy-Item .\api-sentinel.example.yml .\api-sentinel.yml
```

Example:

```yaml
concurrency: 5
timeoutMs: 5000
maxLatencyMs: 1500

endpoints:
  - name: Public API
    url: https://api.example.com/health
    method: GET
    expectedStatus: [200, 204]
    bodyContains: '"status":"ok"'
    headers:
      Authorization: "Bearer ${API_TOKEN}"

  - name: Local readiness check
    url: http://localhost:3000/ready
    expectedStatus: [200]
    maxLatencyMs: 500
```

`concurrency`, `timeoutMs`, and `maxLatencyMs` are optional global defaults. Each endpoint can override `timeoutMs` or `maxLatencyMs`. `expectedStatus` defaults to `[200]`; supported methods are `GET`, `HEAD`, `POST`, `PUT`, `PATCH`, and `DELETE`. A request body can be set with `body` for methods other than `GET` and `HEAD`.

The response-text check scans at most the first 1 MiB of the response body. Endpoint URLs must use HTTP or HTTPS and must not contain embedded credentials.

## Usage

Set any required environment variables, then run the checks:

```powershell
$env:API_TOKEN = "your-token"
api-sentinel --config .\api-sentinel.yml
```

Override concurrency or request JSON output:

```powershell
api-sentinel --config .\api-sentinel.yml --concurrency 10
api-sentinel --config .\api-sentinel.yml --json
```

Run the local test suite:

```powershell
npm test
```

The JSON report includes endpoint names, status codes, latency, pass/fail results, and a summary. It deliberately omits configured URLs and headers.

## Web checker

The Vercel landing page includes a browser-based checker for one-off HTTPS `GET` and `HEAD` requests. It displays the HTTP status and response time, and compares the status with the expected code. The request runs directly from your browser; the target API must permit CORS. This does not bypass CORS or use a server-side proxy. Response bodies are discarded without inspection after at most 64 KiB.

For safety, the web checker sends no cookies, credentials, custom headers, or request body; it does not follow redirects and rejects IP-literal and obvious local hostnames. Avoid URLs containing secrets. Use the CLI for authenticated APIs, HTTP endpoints, body-content checks, or CI workflows.

## Deploy the landing page to Vercel

This project is a Node.js CLI, not a hosted API-monitoring service. Vercel serves the static project landing page in `public/`; the CLI itself runs locally or in CI. The included `vercel.json` runs `npm run build` and sets `public` as the output directory.

To deploy, import this repository into Vercel and use the repository root as the project root. Vercel will use the build and output settings from `vercel.json`. The build compiles the CLI and publishes `public/index.html` as the website.

## Suggested GitHub topics

`api-monitoring`, `health-check`, `cli`, `typescript`, `nodejs`, `devops`, `uptime`
