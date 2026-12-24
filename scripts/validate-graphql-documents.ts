#!/usr/bin/env bun
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { buildASTSchema, parse, validate } from "graphql";

import { loadSchemaSource, loadUpstreamSchema } from "./schema-source.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DOCUMENTS_PATH = path.join(ROOT, "src/graphql/documents.ts");

type FragmentMap = Map<string, string>;

function extractTaggedTemplates(source: string): Array<{ name: string; body: string }> {
  const docs: Array<{ name: string; body: string }> = [];
  // Matches: export const NAME = /* GraphQL */ `...`  or  const NAME = /* GraphQL */ `...`
  const re = /(?:export\s+)?const ([A-Z0-9_]+) = \/\* GraphQL \*\/ `([\s\S]*?)`\s*;/g;
  for (const match of source.matchAll(re)) {
    const name = match[1];
    const body = match[2];
    if (!name || body === undefined) continue;
    docs.push({ name, body });
  }
  return docs;
}

function expandInterpolations(body: string, fragments: FragmentMap, stack: string[] = []): string {
  return body.replace(/\$\{([A-Z0-9_]+)\}/g, (_full, name: string) => {
    if (stack.includes(name)) {
      throw new Error(`Circular GraphQL fragment interpolation: ${[...stack, name].join(" -> ")}`);
    }
    const fragment = fragments.get(name);
    if (fragment === undefined) {
      throw new Error(`Unknown GraphQL fragment interpolation: ${name}`);
    }
    return expandInterpolations(fragment, fragments, [...stack, name]);
  });
}

function extractOperations(source: string): Array<{ name: string; body: string }> {
  const templates = extractTaggedTemplates(source);
  const fragments: FragmentMap = new Map(templates.map((t) => [t.name, t.body]));
  const operations: Array<{ name: string; body: string }> = [];

  for (const template of templates) {
    const expanded = expandInterpolations(template.body, fragments);
    if (!/^\s*(query|mutation|subscription)\b/i.test(expanded)) continue;
    operations.push({ name: template.name, body: expanded });
  }
  return operations;
}

async function main(): Promise<void> {
  const [mode, ref, extra] = process.argv.slice(2);
  const advisory = mode === "--upstream";
  if (extra || (advisory ? !ref : ref || (mode && mode !== "--pinned"))) {
    throw new Error("Expected --pinned or --upstream <commit SHA>");
  }
  const schemaSource = advisory
    ? await loadUpstreamSchema(ref ?? "")
    : await loadSchemaSource(ROOT, mode === "--pinned" ? {} : process.env);
  const schema = buildASTSchema(parse(schemaSource));
  const documentsSource = await readFile(DOCUMENTS_PATH, "utf8");
  const documents = extractOperations(documentsSource);

  if (documents.length === 0) {
    throw new Error(`No GraphQL operations found in ${DOCUMENTS_PATH}`);
  }

  // Preferences query is built from the CLI category/channel enums so selection sets cannot drift.
  const { NOTIFICATION_CATEGORIES, NOTIFICATION_CHANNELS } =
    await import("../src/commands/notifications/constants.ts");
  const { buildUserNotificationPreferencesQuery } = await import("../src/graphql/documents.ts");
  documents.push({
    name: "USER_NOTIFICATION_PREFERENCES_QUERY",
    body: buildUserNotificationPreferencesQuery(NOTIFICATION_CATEGORIES, NOTIFICATION_CHANNELS),
  });

  let failures = 0;
  for (const doc of documents) {
    try {
      const document = parse(doc.body);
      const errors = validate(schema, document);
      if (errors.length) {
        failures += 1;
        console.error(`\n${doc.name}:`);
        for (const error of errors) {
          console.error(`  - ${error.message}`);
        }
      } else {
        console.log(`ok  ${doc.name}`);
      }
    } catch (err) {
      failures += 1;
      const message = err instanceof Error ? err.message : String(err);
      console.error(`\n${doc.name}: parse error: ${message}`);
    }
  }

  console.log(`\nValidated ${documents.length} documents; ${failures} failed.`);
  if (failures > 0 && !advisory) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error("Schema check incomplete:", error instanceof Error ? error.message : String(error));
  process.exitCode = 2;
});
