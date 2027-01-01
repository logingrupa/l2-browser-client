import type { OwnerPose } from "../../../src/effects/particles/sim/particleState";
import { capturedRotator, capturedVector, pinnedReaDeliveryFixtureText, type CapturedTriple } from "./reaDeliveryFixture";

const emitterCoordsRw22ManifestSha256 = "b9e081ae0e73c2f65094c8cd70f704c20300eec90cea7ee4f14ffb326fa16e52";

function pinnedEmitterCoordsRw22FixtureText(fileName: string): string {
  return pinnedReaDeliveryFixtureText("emitter-coords-rw22", emitterCoordsRw22ManifestSha256, fileName);
}

export interface Rw22Pose {
  readonly location: CapturedTriple;
  readonly rotation: CapturedTriple;
  readonly velocity?: CapturedTriple;
}

export interface Rw22EmitterSetup {
  readonly emitter: string;
  readonly coordinateSystem: number;
  readonly useRotationFrom: number;
  readonly acceleration: CapturedTriple;
  readonly independentSprayAccel: number;
  readonly startLocationOffset: CapturedTriple;
  readonly startLocationRange: readonly number[];
  readonly startLocationShape: number;
  readonly startVelocityRange: readonly number[];
  readonly globalOffset478: CapturedTriple;
  readonly warmup418: readonly [number, number];
}

export interface Rw22SetupRow {
  readonly label: string;
  readonly setup: string;
  readonly cls: string;
  readonly relativeLocation1fc: CapturedTriple;
  readonly relativeRotation208: CapturedTriple;
  readonly speedRate3f0: number;
  readonly rotEmitter3f4: number;
  readonly rotPerSecond3f8: CapturedTriple;
  readonly emitters: readonly Rw22EmitterSetup[];
}

export interface Rw22SpawnedParticle {
  readonly location: CapturedTriple;
  readonly old: CapturedTriple;
  readonly velocity: CapturedTriple;
  readonly start: CapturedTriple;
  readonly revolutionCenter: CapturedTriple;
  readonly storedRotation: CapturedTriple;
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
  readonly velocity: CapturedTriple;
}

export interface Rw22ReplayRow {
  readonly tick: number;
  readonly dt: number;
  readonly actorAtUpdate: Rw22Pose;
  readonly actorAtDraw: Rw22Pose | null;
  readonly births: readonly { readonly order: string; readonly particle: number; readonly ageAtEndOfUpdate: number; readonly stored: CapturedTriple }[];
  readonly particles: readonly (readonly [string, number, number, CapturedTriple, CapturedTriple | null])[];
}

export interface Rw22Replay {
  readonly effect: string;
  readonly scene: string;
  readonly emitters: readonly { readonly emitter: string; readonly cls: "MeshEmitter" | "SpriteEmitter"; readonly coordinateSystem: number; readonly startLocationOffset: CapturedTriple }[];
  readonly rows: readonly Rw22ReplayRow[];
}

export interface Rw22DrawnParticle {
  readonly index: number;
  readonly location: CapturedTriple;
  readonly size: CapturedTriple;
  readonly spinStart: CapturedTriple;
  readonly spinRate: CapturedTriple;
  readonly time: number;
  readonly storedRotation: CapturedTriple;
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
  readonly draw: readonly Rw22DrawCheck[];
  readonly meshOrientation: readonly Rw22MeshOrientationCheck[];
  readonly movement: readonly Rw22MovementCheck[];
  readonly timing: readonly Rw22TimingCheck[];
  readonly note: string;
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

export function rw22OwnerPose(pose: Rw22Pose, velocity: CapturedTriple = pose.velocity ?? [0, 0, 0]): OwnerPose {
  return { location: capturedVector(pose.location), rotation: capturedRotator(pose.rotation), velocity: capturedVector(velocity) };
}

export function isRw22SpawnEntry(entry: Rw22TickRow["spawns"][number]): entry is Rw22SpawnEntry {
  return "spawn" in entry;
}
