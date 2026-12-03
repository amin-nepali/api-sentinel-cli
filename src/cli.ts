#!/usr/bin/env node

import { readFile } from "node:fs/promises";
import { checkAll } from "./check.js";
import { parseConfig } from "./config.js";
import { printReport } from "./output.js";

interface CliOptions {
  configPath: string;
  json: boolean;
  concurrency?: number;
  help: boolean;
}

function positiveIntegerArgument(value: string, option: string): number {
  if (!/^[1-9]\d*$/.test(value)) {
    throw new Error(`${option} must be a positive integer.`);
  }

  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed > 100) {
    throw new Error(`${option} must be an integer between 1 and 100.`);
  }

  return parsed;
}

function parseArguments(args: string[]): CliOptions {
  const options: CliOptions = {
    configPath: "api-sentinel.yml",
    json: false,
    help: false,
  };

  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];

    if (argument === "--help" || argument === "-h") {
      options.help = true;
    } else if (argument === "--json") {
      options.json = true;
    } else if (argument === "--config" || argument === "-c") {
      const value = args[index + 1];
      if (value === undefined || value.startsWith("-")) {
        throw new Error(`${argument} requires a file path.`);
      }
      options.configPath = value;
      index += 1;
    } else if (argument === "--concurrency") {
      const value = args[index + 1];
      if (value === undefined) {
        throw new Error("--concurrency requires a number.");
      }
      options.concurrency = positiveIntegerArgument(value, "--concurrency");
      index += 1;
    } else {
      throw new Error(`Unknown option: ${argument}`);
    }
  }

  return options;
}

function printHelp(): void {
  console.log(`API Sentinel CLI

Usage:
  api-sentinel [options]

Options:
  -c, --config <file>   YAML configuration file (default: api-sentinel.yml)
      --concurrency <n> Maximum concurrent requests (1-100)
      --json            Print a JSON report
  -h, --help            Show this help
`);
}

async function main(): Promise<void> {
  const options = parseArguments(process.argv.slice(2));
  if (options.help) {
    printHelp();
    return;
  }

  const source = await readFile(options.configPath, "utf8");
  const config = parseConfig(source);
  if (options.concurrency !== undefined) {
    config.concurrency = options.concurrency;
  }

  const report = await checkAll(config);
  printReport(report, options.json);
  process.exitCode = report.results.some((result) => !result.ok) ? 1 : 0;
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`api-sentinel: ${message}`);
  process.exitCode = 2;
});
