import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect } from "vitest";
import type { OwnerPose } from "../../../src/effects/particles/sim/particleState";
import type { Vector3 } from "../../../src/shared/math/vector3";

const emitterFollowupsRw25ManifestSha256 = "c5ceb0568a5a8a44f37a98ea209ff50d152ca5a244f728d2e9e1180c5e72f8f2";

export type Rw25Triple = readonly [number, number, number];

export interface Rw25Birth {
  readonly scene: string;
  readonly effect: string;
  readonly emitter: string;
  readonly assetName: string;
  readonly coordinateSystem: number;
  readonly velocityDirectionFrom: number;
  readonly independentSprayAccel: number;
  readonly emitterAcceleration: Rw25Triple;
  readonly age: number;
  readonly actor: { readonly location: Rw25Triple; readonly rotation: Rw25Triple; readonly velocity: Rw25Triple };
  readonly locationBeforeSwitch: Rw25Triple;
  readonly locationAtDirection: Rw25Triple;
  readonly velocityBeforeDirection: Rw25Triple;
  readonly location: Rw25Triple;
  readonly velocity: Rw25Triple;
  readonly acceleration: Rw25Triple;
  readonly oldLocation: Rw25Triple;
}

export interface Rw25Answer {
  readonly inputHashes: Readonly<Record<string, string>>;
  readonly pseudocode: string;
  readonly claims: readonly { readonly id: string; readonly answer: string; readonly addresses: readonly string[] }[];
  readonly unresolved: readonly string[];
}

export interface Rw25ComparedBirths {
  readonly relativeBirths: number;
  readonly relativeCompared: number;
  readonly rows: readonly { readonly coordinateSystem: number; readonly compared: boolean; readonly births: Readonly<Record<string, number>> }[];
}

export interface Rw25ShippedSpray {
  readonly spritesBySystemAndDirection: readonly { readonly coordinateSystem: number; readonly useDirectionAs: number; readonly emitters: number }[];
  readonly sprayWithSidewaysAcceleration: readonly { readonly object: string; readonly acceleration: Rw25Triple; readonly independentSprayAccel: boolean }[];
  readonly sprayWithIndependentSprayAccel: readonly { readonly object: string; readonly acceleration: Rw25Triple }[];
}

function emitterFollowupsRw25FixtureBytes(fileName: string): Buffer {
  return readFileSync(new URL(`../../fixtures/emitter-followups-rw25/${fileName}`, import.meta.url));
}

function pinnedEmitterFollowupsRw25FixtureText(fileName: string): string {
  const manifestBytes = emitterFollowupsRw25FixtureBytes("manifest.json");
  expect(createHash("sha256").update(manifestBytes).digest("hex")).toBe(emitterFollowupsRw25ManifestSha256);
  const bytes = emitterFollowupsRw25FixtureBytes(fileName);
  const pinned = (JSON.parse(manifestBytes.toString("utf8")) as { files: Record<string, string> }).files[fileName];
  expect(createHash("sha256").update(bytes).digest("hex")).toBe(pinned);
  return bytes.toString("utf8");
}

export function readEmitterFollowupsRw25Births(): Rw25Birth[] {
  return pinnedEmitterFollowupsRw25FixtureText("births.jsonl").trim().split("\n").map(line => JSON.parse(line) as Rw25Birth);
}

export function readEmitterFollowupsRw25Answer(questionFileName: "q1.json" | "q2.json" | "q5.json"): Rw25Answer {
  return JSON.parse(pinnedEmitterFollowupsRw25FixtureText(questionFileName)) as Rw25Answer;
}

export function readEmitterFollowupsRw25ComparedBirths(): Rw25ComparedBirths {
  return JSON.parse(pinnedEmitterFollowupsRw25FixtureText("rw22-compared-births.json")) as Rw25ComparedBirths;
}

export function readEmitterFollowupsRw25ShippedSpray(): Rw25ShippedSpray {
  return JSON.parse(pinnedEmitterFollowupsRw25FixtureText("shipped-spray.json")) as Rw25ShippedSpray;
}

export function rw25Vector([x, y, z]: Rw25Triple): Vector3 {
  return { x, y, z };
}

export function rw25OwnerPose(birth: Rw25Birth): OwnerPose {
  const [pitch, yaw, roll] = birth.actor.rotation;
  return { location: rw25Vector(birth.actor.location), rotation: { pitch, yaw, roll }, velocity: rw25Vector(birth.actor.velocity) };
}
