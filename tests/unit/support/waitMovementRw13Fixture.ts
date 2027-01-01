import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect } from "vitest";

const waitMovementRw13ManifestSha256 = "af1319ef550f84305f4d6ff8bc98b71e5cd6e3c5e1938018b27063c617c7e88d";

export interface WalkNameBody {
  readonly body: string;
  readonly walkAnimName: readonly string[];
  readonly found: readonly boolean[];
  readonly runFound: readonly boolean[];
}

function waitMovementRw13FixtureBytes(fileName: string): Buffer {
  return readFileSync(new URL(`../../fixtures/wait-movement-rw13/${fileName}`, import.meta.url));
}

export function pinnedWaitMovementRw13FixtureText(fileName: string): string {
  const manifestBytes = waitMovementRw13FixtureBytes("manifest.json");
  expect(createHash("sha256").update(manifestBytes).digest("hex")).toBe(waitMovementRw13ManifestSha256);
  const bytes = waitMovementRw13FixtureBytes(fileName);
  const pinned = (JSON.parse(manifestBytes.toString("utf8")) as { files: Record<string, string> }).files[fileName];
  expect(createHash("sha256").update(bytes).digest("hex")).toBe(pinned);
  return bytes.toString("utf8");
}

export function pinnedWalkNameBodies(): readonly WalkNameBody[] {
  return (JSON.parse(pinnedWaitMovementRw13FixtureText("walk-names.json")) as { readonly bodies: readonly WalkNameBody[] }).bodies;
}
