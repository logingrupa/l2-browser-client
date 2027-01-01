import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect } from "vitest";

const movementFollowupsRw24ManifestSha256 = "176fdfc55721e804f2539f267035d2323bfaa962a73254632376b261f4a04600";

function movementFollowupsRw24FixtureBytes(fileName: string): Buffer {
  return readFileSync(new URL(`../../fixtures/movement-followups-rw24/${fileName}`, import.meta.url));
}

export function pinnedMovementFollowupsRw24FixtureText(fileName: string): string {
  const manifestBytes = movementFollowupsRw24FixtureBytes("manifest.json");
  expect(createHash("sha256").update(manifestBytes).digest("hex")).toBe(movementFollowupsRw24ManifestSha256);
  const bytes = movementFollowupsRw24FixtureBytes(fileName);
  const pinned = (JSON.parse(manifestBytes.toString("utf8")) as { files: Record<string, string> }).files[fileName];
  expect(createHash("sha256").update(bytes).digest("hex")).toBe(pinned);
  return bytes.toString("utf8");
}
