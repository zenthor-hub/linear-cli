import { Command } from "commander";

import packageJson from "../../package.json" with { type: "json" };
import { CliError } from "../errors.ts";
import { auditMutation, isApplied } from "../output/audit.ts";
import {
  errorEnvelope,
  printJson,
  successEnvelope,
  type SuccessEnvelope,
} from "../output/format.ts";

export interface GlobalOptions {
  json?: boolean;
  debug?: boolean;
  profile?: string;
}

export function addGlobalOptions(program: Command): Command {
  return program
    .version(packageJson.version)
    .option("--json", "emit machine-readable JSON envelopes")
    .option("--debug", "print redacted request diagnostics to stderr")
    .option("--profile <name>", "use an explicitly named stored credential profile");
}

export function globals(command: Command): GlobalOptions {
  const options = command.optsWithGlobals() as GlobalOptions;
  if (options.profile) process.env.LINEAR_PROFILE = options.profile;
  return options;
}

/**
 * Run a command body and render its result.
 *
 * Exit codes: 0 success; 2 for ConfigError/usage; 1 for any other failure.
 * `--json` output still exits non-zero on error.
 */
export async function run<T>(
  operation: string,
  global: GlobalOptions,
  body: () => Promise<T>,
  formatHuman: (data: T) => string,
  formatJson: (operation: string, data: T) => SuccessEnvelope<unknown> = successEnvelope,
): Promise<void> {
  try {
    const data = await body();
    if (isApplied(data)) {
      auditMutation(operation, data, new Date().toISOString());
    }
    if (global.json) {
      printJson(formatJson(operation, data));
    } else {
      process.stdout.write(`${formatHuman(data)}\n`);
    }
  } catch (err) {
    // A confirmed mutation can still fail a post-write check.
    if (err instanceof CliError && "details" in err && isApplied(err.details)) {
      auditMutation(operation, err.details, new Date().toISOString());
    }
    if (global.json) {
      printJson(errorEnvelope(operation, err));
    } else {
      const message = err instanceof Error ? err.message : String(err);
      process.stderr.write(`error: ${message}\n`);
    }
    process.exitCode = err instanceof CliError ? err.exitCode : 1;
  }
}

export function collect(value: string, previous: string[]): string[] {
  return [...previous, value];
}
