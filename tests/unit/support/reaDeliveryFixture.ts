import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect } from "vitest";
import type { Rotator } from "../../../src/effects/particles/sim/emitterRecords";
import type { Vector3 } from "../../../src/shared/math/vector3";

export type CapturedTriple = readonly [number, number, number];

function reaDeliveryFixtureBytes(fixtureFolder: string, fileName: string): Buffer {
  return readFileSync(new URL(`../../fixtures/${fixtureFolder}/${fileName}`, import.meta.url));
}

export function pinnedReaDeliveryFixtureText(fixtureFolder: string, manifestSha256: string, fileName: string): string {
  const manifestBytes = reaDeliveryFixtureBytes(fixtureFolder, "manifest.json");
  expect(createHash("sha256").update(manifestBytes).digest("hex")).toBe(manifestSha256);
  const bytes = reaDeliveryFixtureBytes(fixtureFolder, fileName);
  const pinned = (JSON.parse(manifestBytes.toString("utf8")) as { files: Record<string, string> }).files[fileName];
  expect(createHash("sha256").update(bytes).digest("hex")).toBe(pinned);
  return bytes.toString("utf8");
}

export function capturedVector([x, y, z]: CapturedTriple): Vector3 {
  return { x, y, z };
}

export function capturedRotator([pitch, yaw, roll]: CapturedTriple): Rotator {
  return { pitch, yaw, roll };
}
