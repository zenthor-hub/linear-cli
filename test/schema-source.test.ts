import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { loadSchemaSource, loadUpstreamSchema } from "../scripts/schema-source.ts";
import { schemaCachePath } from "../src/graphql/schema-pin.ts";

const source = "type Query { id: ID! }";
const pin = { ref: "a".repeat(40), sha256: createHash("sha256").update(source).digest("hex") };
const request = vi.fn<typeof fetch>();
let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "linear-schema-"));
  vi.stubGlobal(
    "fetch",
    request.mockReset().mockImplementation(async () => new Response(source)),
  );
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await rm(root, { recursive: true, force: true });
});

it("reuses a verified hit but fetches again when only the revision changes", async () => {
  await loadSchemaSource(root, {}, pin);
  expect(await loadSchemaSource(root, {}, pin)).toBe(source);
  const next = { ...pin, ref: "b".repeat(40) };
  await loadSchemaSource(root, {}, next);
  expect(request).toHaveBeenCalledTimes(2);
  expect(request).toHaveBeenLastCalledWith(expect.stringContaining(`/${next.ref}/`));
  for (const { ref } of [pin, next]) {
    expect(await readFile(schemaCachePath(root, ref), "utf8")).toBe(source);
  }
});

it("rejects corrupt downloads before caching and checks explicit cache paths too", async () => {
  const cache = join(root, "custom.graphql");
  const env = { LINEAR_SCHEMA_CACHE: cache };
  request.mockResolvedValueOnce(new Response("wrong"));
  await expect(loadSchemaSource(root, env, pin)).rejects.toThrow("SHA-256 mismatch");
  await expect(readFile(cache)).rejects.toMatchObject({ code: "ENOENT" });
  await writeFile(cache, "x".repeat(2000));
  await expect(loadSchemaSource(root, env, pin)).rejects.toThrow("SHA-256 mismatch");
  expect(request).toHaveBeenCalledTimes(1);
});

it("prioritizes local files and keeps URL overrides separate from pinned bytes", async () => {
  await loadSchemaSource(root, {}, pin);
  const file = join(root, "local.graphql");
  await writeFile(file, "local");
  const env = {
    LINEAR_SCHEMA_URL: "https://example.test/schema",
    LINEAR_SCHEMA_CACHE: schemaCachePath(root, pin.ref),
  };
  expect(await loadSchemaSource(root, { ...env, SCHEMA_PATH: file }, pin)).toBe("local");
  request.mockResolvedValueOnce(new Response("custom"));
  expect(await loadSchemaSource(root, env, pin)).toBe("custom");
  expect(request).toHaveBeenLastCalledWith(env.LINEAR_SCHEMA_URL);
  expect(await loadSchemaSource(root, {}, pin)).toBe(source);
  expect(request).toHaveBeenCalledTimes(2);
});

it("requires a comparison SHA and surfaces transport failures separately", async () => {
  await expect(loadUpstreamSchema("master")).rejects.toThrow("commit SHA");
  expect(request).not.toHaveBeenCalled();
  request.mockRejectedValueOnce(new Error("offline"));
  await expect(loadUpstreamSchema(pin.ref)).rejects.toThrow("Schema download failed: offline");
  request.mockResolvedValueOnce(new Response(null, { status: 404 }));
  await expect(loadUpstreamSchema(pin.ref)).rejects.toThrow("HTTP 404");
});
