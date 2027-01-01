import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect } from "vitest";

const waitMovementRw16ManifestSha256 = "1f836275c6d51b1afdc71958005e76d0ddf834337ffa61137d9e2025f83a59e5";

function waitMovementRw16FixtureBytes(fileName: string): Buffer {
  return readFileSync(new URL(`../../fixtures/wait-movement-rw16/${fileName}`, import.meta.url));
}

export function pinnedWaitMovementRw16FixtureText(fileName: string): string {
  const manifestBytes = waitMovementRw16FixtureBytes("manifest.json");
  expect(createHash("sha256").update(manifestBytes).digest("hex")).toBe(waitMovementRw16ManifestSha256);
  const bytes = waitMovementRw16FixtureBytes(fileName);
  const pinned = (JSON.parse(manifestBytes.toString("utf8")) as { files: Record<string, string> }).files[fileName];
  expect(createHash("sha256").update(bytes).digest("hex")).toBe(pinned);
  return bytes.toString("utf8");
}
