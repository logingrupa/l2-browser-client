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
  readonly orientedSpraySprites: readonly { readonly object: string; readonly useDirectionAs: number; readonly fadeIn: boolean }[];
  readonly sprayWithSidewaysAcceleration: readonly { readonly object: string; readonly acceleration: Rw25Triple; readonly independentSprayAccel: boolean }[];
  readonly sprayWithIndependentSprayAccel: readonly { readonly object: string; readonly acceleration: Rw25Triple }[];
}

export interface Rw25ActorPose {
  readonly location: Rw25Triple;
  readonly rotation: Rw25Triple;
}

export type Rw25PetReturnParticle = readonly [emitter: string, particleNumber: number, bornWhileHidden: boolean, age: number, storedLocation: Rw25Triple,
  drawnWorldPosition: Rw25Triple | null];

export interface Rw25PetReturnRow {
  readonly tick: number;
  readonly time: number;
  readonly drawn: boolean;
  readonly owner: Rw25ActorPose;
  readonly actorAtUpdate: Rw25ActorPose;
  readonly actorAtDraw: Rw25ActorPose | null;
  readonly births: readonly { readonly emitter: string; readonly assetName: string; readonly coordinateSystem: number; readonly particle: number;
    readonly location: Rw25Triple; readonly actor: Rw25ActorPose }[];
  readonly particles: readonly Rw25PetReturnParticle[];
}

export interface Rw25PetReturns {
  readonly effect: string;
  readonly hiddenTicks: readonly [number, number];
  readonly hiddenSeconds: number;
  readonly birthsWhileHidden: readonly { readonly assetName: string; readonly coordinateSystem: number; readonly births: number }[];
  readonly emitters: readonly { readonly emitter: string; readonly assetName: string; readonly coordinateSystem: number; readonly name: string }[];
  readonly columns: readonly string[];
  readonly rows: readonly Rw25PetReturnRow[];
}

export type Rw25TrailerTick = readonly [tick: number, dt: number, ownerRotation: Rw25Triple, rotationBeforeTheTick: Rw25Triple, rotationAfterTheTick: Rw25Triple,
  rotationInTheNextDraw: Rw25Triple | null];

export interface Rw25RotatingTrailer {
  readonly trailer: string;
  readonly rotPerSecond: Rw25Triple;
  readonly flags64: string;
  readonly columns: readonly string[];
  readonly ticks: readonly Rw25TrailerTick[];
}

export interface Rw25RotatingTrailers {
  readonly note: string;
  readonly effects: { readonly el_ice_dagger_pr: Rw25RotatingTrailer; readonly el_ice_dagger_ca: Rw25RotatingTrailer };
}

export interface Rw25OrientedFrameRow {
  readonly tick: number;
  readonly drawOfThisEmitter: number;
  readonly emitter: string;
  readonly spinParticles: boolean;
  readonly particle: number;
  readonly location: Rw25Triple;
  readonly oldLocation: Rw25Triple;
  readonly unitDirection: Rw25Triple;
  readonly quadUpAxis: Rw25Triple;
  readonly size: Rw25Triple;
  readonly actor: Rw25Triple;
}

export interface Rw25OrientedFirstFrames {
  readonly note: string;
  readonly quadsWithoutSpinCompared: number;
  readonly largestGapOfTheAxis: number;
  readonly rows: readonly Rw25OrientedFrameRow[];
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

export function readEmitterFollowupsRw25Answer(questionFileName: "q1.json" | "q2.json" | "q3.json" | "q4.json" | "q5.json" | "q6.json"): Rw25Answer {
  return JSON.parse(pinnedEmitterFollowupsRw25FixtureText(questionFileName)) as Rw25Answer;
}

export function readEmitterFollowupsRw25OrientedFirstFrames(): Rw25OrientedFirstFrames {
  return JSON.parse(pinnedEmitterFollowupsRw25FixtureText("oriented-first-frames.json")) as Rw25OrientedFirstFrames;
}

export function readEmitterFollowupsRw25ComparedBirths(): Rw25ComparedBirths {
  return JSON.parse(pinnedEmitterFollowupsRw25FixtureText("rw22-compared-births.json")) as Rw25ComparedBirths;
}

export function readEmitterFollowupsRw25ShippedSpray(): Rw25ShippedSpray {
  return JSON.parse(pinnedEmitterFollowupsRw25FixtureText("shipped-spray.json")) as Rw25ShippedSpray;
}

export function readEmitterFollowupsRw25PetReturns(): Rw25PetReturns {
  const petReturns = JSON.parse(pinnedEmitterFollowupsRw25FixtureText("pet-returns.json")) as Rw25PetReturns;
  expect(petReturns.columns).toEqual(["emitter", "particle number in order of birth", "born while hidden", "age", "stored location", "world position in the draw call"]);
  return petReturns;
}

export function readEmitterFollowupsRw25RotatingTrailers(): Rw25RotatingTrailers {
  const rotatingTrailers = JSON.parse(pinnedEmitterFollowupsRw25FixtureText("rotating-trailers.json")) as Rw25RotatingTrailers;
  for (const trailer of Object.values(rotatingTrailers.effects)) {
    expect(trailer.columns).toEqual(["tick", "dt", "owner rotation", "rotation before the tick", "rotation after the tick", "rotation in the next draw"]);
  }
  return rotatingTrailers;
}

export function rw25Vector([x, y, z]: Rw25Triple): Vector3 {
  return { x, y, z };
}

export function rw25Rotator([pitch, yaw, roll]: Rw25Triple): { readonly pitch: number; readonly yaw: number; readonly roll: number } {
  return { pitch, yaw, roll };
}

export function rw25OwnerPose(birth: Rw25Birth): OwnerPose {
  return { location: rw25Vector(birth.actor.location), rotation: rw25Rotator(birth.actor.rotation), velocity: rw25Vector(birth.actor.velocity) };
}
