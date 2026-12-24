import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import {
  readPinnedSchema,
  SCHEMA_PIN,
  schemaCachePath,
  verifySchema,
} from "../src/graphql/schema-pin.ts";

function schemaUrl(ref: string) {
  if (!/^[a-f0-9]{40}$/.test(ref))
    throw new Error("Expected a full lowercase linear/linear commit SHA");
  return `https://raw.githubusercontent.com/linear/linear/${ref}/packages/sdk/src/schema.graphql`;
}

async function download(url: string) {
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return Buffer.from(await response.arrayBuffer());
  } catch (error) {
    throw new Error(
      `Schema download failed: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

export async function loadSchemaSource(root: string, env: NodeJS.ProcessEnv, pin = SCHEMA_PIN) {
  const file = env.SCHEMA_PATH?.trim();
  if (file) {
    console.log("Using SCHEMA_PATH override");
    return readFile(file, "utf8");
  }
  const url = env.LINEAR_SCHEMA_URL?.trim();
  if (url) {
    console.log("Using uncached LINEAR_SCHEMA_URL override");
    return (await download(url)).toString("utf8");
  }

  console.log(`Pinned Linear schema ${pin.ref}`);
  const cache = env.LINEAR_SCHEMA_CACHE?.trim() || schemaCachePath(root, pin.ref);
  const cached = await readPinnedSchema(cache, pin);
  if (cached !== null) return cached;
  const bytes = await download(schemaUrl(pin.ref));
  verifySchema(bytes, pin);
  await mkdir(dirname(cache), { recursive: true });
  await writeFile(cache, bytes);
  return bytes.toString("utf8");
}

export async function loadUpstreamSchema(ref: string) {
  const url = schemaUrl(ref);
  console.log(`Advisory Linear schema comparison ${ref}`);
  return (await download(url)).toString("utf8");
}
