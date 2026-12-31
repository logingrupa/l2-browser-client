import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

export const rw17AddendumManifestSha256 = "6566b809d519b844a79e7dab523a22d1cb6b1a90cda70322e4c955b247d36f48";
export const rw17AddendumSource = `rea-deliveries/20261231-skeletal-layout-rw17 manifest ${rw17AddendumManifestSha256}`;

function fixtureBytes(fileName: string): Buffer {
  return readFileSync(new URL(`../../fixtures/rw17-addendum/${fileName}`, import.meta.url));
}

function sha256Hex(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function pinnedRw17AddendumText(fileName: string): string {
  const manifestBytes = fixtureBytes("manifest.json");
  if (sha256Hex(manifestBytes) !== rw17AddendumManifestSha256) throw new Error(`tests/fixtures/rw17-addendum/manifest.json is not the pinned ${rw17AddendumManifestSha256}.`);
  const pinned = (JSON.parse(manifestBytes.toString("utf8")) as { files: Record<string, string> }).files[fileName];
  const bytes = fixtureBytes(fileName);
  if (pinned === undefined || sha256Hex(bytes) !== pinned) throw new Error(`tests/fixtures/rw17-addendum/${fileName} is not the file the RW-17 manifest pins.`);
  return bytes.toString("utf8");
}
