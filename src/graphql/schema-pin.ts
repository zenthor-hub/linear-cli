import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

export const SCHEMA_PIN = {
  ref: "618a737a4e6aa279b7853c650f79f209a5142bbc",
  sha256: "20061a8427b66237c3e850775ddf0450b6d2de73a6250735d5e6b17070d4f7c8",
};

export function schemaCachePath(root: string, ref: string) {
  return resolve(root, ".cache", `linear-schema-${ref}.graphql`);
}

export function verifySchema(bytes: Uint8Array, pin: typeof SCHEMA_PIN) {
  const digest = createHash("sha256").update(bytes).digest("hex");
  if (digest !== pin.sha256) {
    throw new Error(
      `Linear schema SHA-256 mismatch for ${pin.ref}: expected ${pin.sha256}, got ${digest}`,
    );
  }
}

export async function readPinnedSchema(file: string, pin: typeof SCHEMA_PIN) {
  const bytes = await readFile(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (!bytes) return null;
  verifySchema(bytes, pin);
  return bytes.toString("utf8");
}
