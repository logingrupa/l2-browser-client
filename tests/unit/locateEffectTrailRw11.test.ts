import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { locateEffectTrailPose, locateEffectTrailSource, type LocateEffectTrail } from "../../src/effects/locateEffectTrail";
import { rotatedLocateEffectOffset } from "../../src/effects/skillEffectActorPoses";

const rw11ManifestSha256 = "afdbb0c056869234";
const trailerPhysics = 10;

type Triple = readonly [number, number, number];
interface TrailStep {
  readonly case: string; readonly tick: number; readonly effect: string; readonly owner: string | null;
  readonly ownerLocation: Triple | null; readonly ownerRotation: Triple | null; readonly before: readonly [Triple, Triple]; readonly location: Triple; readonly rotation: Triple;
}
interface SpawnFrame {
  readonly location: Triple; readonly rotation: Triple; readonly physics34: number; readonly owner3c: string | null; readonly flags: readonly string[];
  readonly relativeTrailOffset68: Triple; readonly trailerPrePivot47c: Triple;
}

function fixtureBytes(fileName: string): Buffer {
  return readFileSync(new URL(`../fixtures/skill-visuals-rw11/${fileName}`, import.meta.url));
}

function pinnedFixture(fileName: string): Buffer {
  const manifestBytes = fixtureBytes("manifest.json");
  expect(createHash("sha256").update(manifestBytes).digest("hex").slice(0, rw11ManifestSha256.length)).toBe(rw11ManifestSha256);
  const bytes = fixtureBytes(fileName);
  expect(createHash("sha256").update(bytes).digest("hex")).toBe((JSON.parse(manifestBytes.toString("utf8")) as { files: Record<string, string> }).files[fileName]);
  return bytes;
}

const trailSteps = pinnedFixture("trail-steps.jsonl").toString("utf8").trim().split("\n").map(line => JSON.parse(line) as TrailStep);
const spawnFrames = (JSON.parse(pinnedFixture("q4.json").toString("utf8")) as { claims: { fixture: { outputs: { spawnFrame: Record<string, SpawnFrame> } } }[] })
  .claims[0]!.fixture.outputs.spawnFrame;
const trailerSpawns = Object.entries(spawnFrames).filter(([, frame]) => frame.physics34 === trailerPhysics);

function stepsOfSpawn(spawnKey: string): TrailStep[] {
  const separator = spawnKey.lastIndexOf(": "), caseName = spawnKey.slice(0, separator), effectName = spawnKey.slice(separator + 2);
  return trailSteps.filter(step => step.case === caseName && step.effect.startsWith(`${effectName} `)).sort((left, right) => left.tick - right.tick);
}

function trailOfSpawnFrame(frame: SpawnFrame, ownerId: string): LocateEffectTrail {
  const [x, y, z] = frame.flags.includes("bRelativeTrail") ? frame.relativeTrailOffset68 : frame.trailerPrePivot47c;
  if (frame.flags.includes("bRelativeTrail")) return { kind: "relative", ownerId, scaledOffset: { x, y, z } };
  return { kind: "pre-pivot", ownerId, turnedOffset: { x, y, z }, rotation: { pitch: frame.rotation[0], yaw: frame.rotation[1], roll: frame.rotation[2] } };
}

const ownerOf = (step: TrailStep) => ({ location: { x: step.ownerLocation![0], y: step.ownerLocation![1], z: step.ownerLocation![2] }, yawUnits: step.ownerRotation![1] });
const pointOf = (location: { readonly x: number; readonly y: number; readonly z: number }) => [location.x, location.y, location.z];

describe(`the LocateEffect trail pose replayed on the 4,602 owned steps of REA's 14 trailer spawns (5,036 of the 14,740 trail-steps.jsonl lines; the 434 owner-gone ones replay through the actor latch in locateEffectTrailPlacementsRw11) (${locateEffectTrailSource})`, () => {
  it("holds 14 trailer spawns, 11 pre-pivot and 3 relative, each with its steps", () => {
    expect(trailerSpawns.map(([, frame]) => frame.flags.includes("bRelativeTrail") ? "relative" : "pre-pivot").sort())
      .toEqual([...Array(11).fill("pre-pivot"), ...Array(3).fill("relative")]);
    expect(trailerSpawns.every(([spawnKey]) => stepsOfSpawn(spawnKey).length > 0)).toBe(true);
  });

  it.each(trailerSpawns)("places %s on its owner plus REA's trail offset on every step with an owner, bit for bit", (spawnKey, frame) => {
    const steps = stepsOfSpawn(spawnKey), trail = trailOfSpawnFrame(frame, steps[0]!.owner ?? "owner");
    for (const step of steps.filter(owned => owned.ownerLocation !== null)) {
      const pose = locateEffectTrailPose(trail, ownerOf(step));
      expect(pointOf(pose.location), `${spawnKey} tick ${step.tick}`).toEqual([...step.location]);
      if (trail.kind === "relative") expect([pose.rotation.pitch, pose.rotation.yaw, pose.rotation.roll], `${spawnKey} tick ${step.tick} rotation`).toEqual([...step.rotation]);
    }
  });

  it("keeps a pre-pivot trail at its spawn rotation while its owner turns", () => {
    const [spawnKey, frame] = trailerSpawns.find(([key]) => key === "trail, Ice Bolt, target moves: el_ice_bolt_ta")!;
    const steps = stepsOfSpawn(spawnKey), trail = trailOfSpawnFrame(frame, steps[0]!.owner!);
    expect(new Set(steps.map(step => step.ownerRotation![1])).size).toBeGreaterThan(1);
    for (const step of steps) {
      const { rotation } = locateEffectTrailPose(trail, ownerOf(step));
      expect([rotation.pitch, rotation.yaw, rotation.roll], `${spawnKey} tick ${step.tick}`).toEqual([...step.rotation]);
    }
  });

  it("spawns a relative trail at its offset turned by the owner rotation, before the first physics step puts it on the owner", () => {
    for (const [spawnKey, frame] of trailerSpawns.filter(([, spawned]) => spawned.flags.includes("bRelativeTrail"))) {
      const [x, y, z] = frame.relativeTrailOffset68;
      const turned = rotatedLocateEffectOffset({ x, y, z }, { pitch: frame.rotation[0], yaw: frame.rotation[1], roll: frame.rotation[2] });
      expect(pointOf(turned).map(component => component + 0), spawnKey).toEqual(frame.location.map(component => component + 0));
    }
  });
});
