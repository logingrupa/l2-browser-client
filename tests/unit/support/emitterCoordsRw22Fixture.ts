import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect } from "vitest";
import type { Rotator } from "../../../src/effects/particles/sim/emitterRecords";
import type { OwnerPose } from "../../../src/effects/particles/sim/particleState";
import type { Vector3 } from "../../../src/shared/math/vector3";

const emitterCoordsRw22ManifestSha256 = "b9e081ae0e73c2f65094c8cd70f704c20300eec90cea7ee4f14ffb326fa16e52";

export type Rw22Triple = readonly [number, number, number];

export interface Rw22Pose {
  readonly location: Rw22Triple;
  readonly rotation: Rw22Triple;
  readonly velocity?: Rw22Triple;
}

export interface Rw22EmitterSetup {
  readonly emitter: string;
  readonly coordinateSystem: number;
  readonly useRotationFrom: number;
  readonly acceleration: Rw22Triple;
  readonly independentSprayAccel: number;
  readonly startLocationOffset: Rw22Triple;
  readonly startLocationRange: readonly number[];
  readonly startLocationShape: number;
  readonly startVelocityRange: readonly number[];
  readonly globalOffset478: Rw22Triple;
  readonly warmup418: readonly [number, number];
}

export interface Rw22SetupRow {
  readonly label: string;
  readonly setup: string;
  readonly cls: string;
  readonly relativeLocation1fc: Rw22Triple;
  readonly relativeRotation208: Rw22Triple;
  readonly speedRate3f0: number;
  readonly rotEmitter3f4: number;
  readonly rotPerSecond3f8: Rw22Triple;
  readonly emitters: readonly Rw22EmitterSetup[];
}

export interface Rw22SpawnedParticle {
  readonly location: Rw22Triple;
  readonly old: Rw22Triple;
  readonly velocity: Rw22Triple;
  readonly start: Rw22Triple;
  readonly revolutionCenter: Rw22Triple;
  readonly storedRotation: Rw22Triple;
  readonly time: number;
}

export interface Rw22SpawnEntry {
  readonly spawn: string;
  readonly coordinateSystem: number;
  readonly spawnTime: number;
  readonly spawnFlags: number;
  readonly pose: Rw22Pose;
  readonly particle: Rw22SpawnedParticle;
}

export interface Rw22TickRow {
  readonly label: string;
  readonly tickOf: string;
  readonly tick: number;
  readonly dt: number;
  readonly spawns: readonly (Rw22SpawnEntry | { readonly update: string })[];
}

export interface Rw22ForcedRow {
  readonly label: string;
  readonly forced: string;
  readonly systems: readonly number[];
  readonly velocity: Rw22Triple;
}

export interface Rw22ReplayRow {
  readonly tick: number;
  readonly dt: number;
  readonly actorAtUpdate: Rw22Pose;
  readonly actorAtDraw: Rw22Pose | null;
  readonly births: readonly { readonly order: string; readonly particle: number; readonly ageAtEndOfUpdate: number; readonly stored: Rw22Triple }[];
  readonly particles: readonly (readonly [string, number, number, Rw22Triple, Rw22Triple | null])[];
}

export interface Rw22Replay {
  readonly effect: string;
  readonly scene: string;
  readonly emitters: readonly { readonly emitter: string; readonly cls: "MeshEmitter" | "SpriteEmitter"; readonly coordinateSystem: number; readonly startLocationOffset: Rw22Triple }[];
  readonly rows: readonly Rw22ReplayRow[];
}

export interface Rw22SpawnCheck {
  readonly coordinateSystem: number;
  readonly particles: number;
  readonly largestGap: number;
}

export interface Rw22DrawnParticle {
  readonly index: number;
  readonly location: Rw22Triple;
  readonly size: Rw22Triple;
  readonly spinStart: Rw22Triple;
  readonly spinRate: Rw22Triple;
  readonly time: number;
  readonly storedRotation: Rw22Triple;
}

export interface Rw22DrawRow {
  readonly label: string;
  readonly tick: number;
  readonly draw: string;
  readonly emitter: string;
  readonly drawnBy: "Mesh" | "Sprite";
  readonly coordinateSystem: number;
  readonly pose: Rw22Pose;
  readonly world: readonly (readonly number[])[];
  readonly particles: readonly Rw22DrawnParticle[];
}

export interface Rw22LiveRows {
  readonly setups: readonly Rw22SetupRow[];
  readonly ticks: readonly Rw22TickRow[];
  readonly draws: readonly Rw22DrawRow[];
  readonly forced: Rw22ForcedRow;
}

export interface Rw22DrawCheck {
  readonly rule: string;
  readonly coordinateSystem: number;
  readonly count: number;
  readonly largestGap: number;
}

export interface Rw22MeshOrientationCheck {
  readonly rule: string;
  readonly coordinateSystem: number;
  readonly matrices: number;
  readonly largestGapRelativeToSize: number;
}

export interface Rw22MovementCheck {
  readonly rule: string;
  readonly scene: string;
  readonly steps: number;
  readonly largestGap: number;
}

export interface Rw22TimingCheck {
  readonly rule: string;
  readonly scene: string;
  readonly ticks: number;
  readonly largestGap: number;
}

export interface Rw22Checks {
  readonly spawn: readonly Rw22SpawnCheck[];
  readonly draw: readonly Rw22DrawCheck[];
  readonly meshOrientation: readonly Rw22MeshOrientationCheck[];
  readonly movement: readonly Rw22MovementCheck[];
  readonly timing: readonly Rw22TimingCheck[];
  readonly note: string;
}

function emitterCoordsRw22FixtureBytes(fileName: string): Buffer {
  return readFileSync(new URL(`../../fixtures/emitter-coords-rw22/${fileName}`, import.meta.url));
}

export function pinnedEmitterCoordsRw22FixtureText(fileName: string): string {
  const manifestBytes = emitterCoordsRw22FixtureBytes("manifest.json");
  expect(createHash("sha256").update(manifestBytes).digest("hex")).toBe(emitterCoordsRw22ManifestSha256);
  const bytes = emitterCoordsRw22FixtureBytes(fileName);
  const pinned = (JSON.parse(manifestBytes.toString("utf8")) as { files: Record<string, string> }).files[fileName];
  expect(createHash("sha256").update(bytes).digest("hex")).toBe(pinned);
  return bytes.toString("utf8");
}

export function readEmitterCoordsRw22LiveRows(): Rw22LiveRows {
  const rows = pinnedEmitterCoordsRw22FixtureText("live-rows.jsonl").trim().split("\n").map(line => JSON.parse(line) as Record<string, unknown>);
  const forced = rows.filter(row => "forced" in row) as unknown as Rw22ForcedRow[];
  if (forced.length !== 1) throw new Error(`live-rows.jsonl holds ${forced.length} forced rows, not 1.`);
  return {
    setups: rows.filter(row => "setup" in row) as unknown as Rw22SetupRow[],
    ticks: rows.filter(row => "tickOf" in row) as unknown as Rw22TickRow[],
    draws: rows.filter(row => "drawnBy" in row) as unknown as Rw22DrawRow[],
    forced: forced[0]!,
  };
}

export function readEmitterCoordsRw22Replay(fileName: string): Rw22Replay {
  return JSON.parse(pinnedEmitterCoordsRw22FixtureText(fileName)) as Rw22Replay;
}

export interface Rw22Answer {
  readonly inputHashes: Readonly<Record<string, string>>;
  readonly pseudocode: string;
  readonly claims: readonly { readonly id: string; readonly addresses: readonly string[] }[];
  readonly unresolved: readonly string[];
}

export interface Rw22ShippedCoordinateSystems {
  readonly total: number;
  readonly counts: readonly { readonly kind: string; readonly coordinateSystem: number; readonly emitters: number }[];
  readonly emittersWithAnotherSystem: readonly { readonly object: string; readonly coordinateSystem: number }[];
}

export function readEmitterCoordsRw22Answer(): Rw22Answer {
  return JSON.parse(pinnedEmitterCoordsRw22FixtureText("q1.json")) as Rw22Answer;
}

export function readEmitterCoordsRw22ShippedCoordinateSystems(): Rw22ShippedCoordinateSystems {
  return JSON.parse(pinnedEmitterCoordsRw22FixtureText("shipped-coordinate-systems.json")) as Rw22ShippedCoordinateSystems;
}

export function readEmitterCoordsRw22Checks(): Rw22Checks {
  return JSON.parse(pinnedEmitterCoordsRw22FixtureText("checks.json")) as Rw22Checks;
}

export function rw22Vector([x, y, z]: Rw22Triple): Vector3 {
  return { x, y, z };
}

export function rw22Rotator([pitch, yaw, roll]: Rw22Triple): Rotator {
  return { pitch, yaw, roll };
}

export function rw22OwnerPose(pose: Rw22Pose, velocity: Rw22Triple = pose.velocity ?? [0, 0, 0]): OwnerPose {
  return { location: rw22Vector(pose.location), rotation: rw22Rotator(pose.rotation), velocity: rw22Vector(velocity) };
}

export function isRw22SpawnEntry(entry: Rw22TickRow["spawns"][number]): entry is Rw22SpawnEntry {
  return "spawn" in entry;
}
