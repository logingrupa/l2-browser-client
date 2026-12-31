import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { locateEffectTrailPose, locateEffectTrailSource, type LocateEffectTrail } from "../../src/effects/locateEffectTrail";
import { rotatedLocateEffectOffset } from "../../src/effects/skillEffectActorPoses";

const rw11ManifestSha256 = "afdbb0c056869234";
const reaRelativeTrailEffectPrefix = "el_ice_dagger_pr ";
const reaRelativeTrailScaledOffset = { x: 18, y: 0, z: 0 };

type Triple = readonly [number, number, number];
interface TrailStep {
  readonly case: string; readonly tick: number; readonly effect: string; readonly owner: string | null;
  readonly ownerLocation: Triple | null; readonly ownerRotation: Triple | null; readonly before: readonly [Triple, Triple]; readonly location: Triple; readonly rotation: Triple;
}

function fixtureBytes(fileName: string): Buffer {
  return readFileSync(new URL(`../fixtures/skill-visuals-rw11/${fileName}`, import.meta.url));
}

function pinnedTrailSteps(): readonly TrailStep[] {
  const manifestBytes = fixtureBytes("manifest.json");
  expect(createHash("sha256").update(manifestBytes).digest("hex").slice(0, rw11ManifestSha256.length)).toBe(rw11ManifestSha256);
  const bytes = fixtureBytes("trail-steps.jsonl");
  const pinned = (JSON.parse(manifestBytes.toString("utf8")) as { files: Record<string, string> }).files["trail-steps.jsonl"];
  expect(createHash("sha256").update(bytes).digest("hex")).toBe(pinned);
  return bytes.toString("utf8").trim().split("\n").map(line => JSON.parse(line) as TrailStep);
}

const trailSteps = pinnedTrailSteps();
const stepsByEffect = new Map<string, TrailStep[]>();
for (const step of trailSteps) {
  const key = `${step.case} / ${step.effect}`;
  stepsByEffect.set(key, [...stepsByEffect.get(key) ?? [], step]);
}
const ownedEffects = [...stepsByEffect].filter(([, steps]) => steps.every(step => step.owner !== null && step.ownerLocation !== null));
const ownerLostEffects = [...stepsByEffect].filter(([, steps]) => steps.some(step => step.ownerLocation === null));

const ownerOf = (step: TrailStep) => ({ location: { x: step.ownerLocation![0], y: step.ownerLocation![1], z: step.ownerLocation![2] }, yawUnits: step.ownerRotation![1] });
const pointOf = (location: { readonly x: number; readonly y: number; readonly z: number }) => [location.x, location.y, location.z];

const isRelativeTrail = (effect: string) => effect.includes(`/ ${reaRelativeTrailEffectPrefix}`);
const spawnedAtOwnOffset = (first: TrailStep) => first.before[0].every((component, axis) => Math.fround(first.ownerLocation![axis]! + component) === first.location[axis]);
const locateEffectTrails = ownedEffects.filter(([, steps]) => spawnedAtOwnOffset(steps[0]!));
const otherSpawnPathTrails = ownedEffects.filter(([effect, steps]) => !isRelativeTrail(effect) && !spawnedAtOwnOffset(steps[0]!)).map(([effect]) => effect);

function trailOfFirstStep(effect: string, first: TrailStep): LocateEffectTrail {
  if (isRelativeTrail(effect)) return { kind: "relative", ownerId: first.owner!, scaledOffset: reaRelativeTrailScaledOffset };
  const [x, y, z] = first.before[0];
  return { kind: "pre-pivot", ownerId: first.owner!, turnedOffset: { x, y, z }, rotation: { pitch: 0, yaw: 0, roll: 0 } };
}

describe(`the LocateEffect trail replayed against every trailer physics step of trail-steps.jsonl (${locateEffectTrailSource})`, () => {
  it("holds 14,740 steps of 44 effects, 42 with their owner on every step", () => {
    expect([trailSteps.length, stepsByEffect.size, ownedEffects.length]).toEqual([14740, 44, 42]);
  });

  it("finds 38 pre-pivot trails at the owner plus their spawn offset, and the three that spawn at the origin come from the transient and type 0 paths", () => {
    expect(locateEffectTrails.filter(([effect]) => !isRelativeTrail(effect)).length).toBe(38);
    expect(otherSpawnPathTrails).toEqual(["type 0, skill 2140 level 1 / e_u059_a 20_20.e_u059_a0", "skill 36, no agent / s_u010_a 20_20.s_u010_a0",
      "skill 36, no agent, no 0x76 packet / s_u010_a 20_20.s_u010_a1"]);
  });

  it.each([...locateEffectTrails.filter(([effect]) => !isRelativeTrail(effect)), ...ownedEffects.filter(([effect]) => isRelativeTrail(effect))])("places %s on its owner plus its trail offset on every step, bit for bit", (effect, steps) => {
    const trail = trailOfFirstStep(effect, steps[0]!);
    for (const step of steps) {
      const pose = locateEffectTrailPose(trail, ownerOf(step));
      expect(pointOf(pose.location), `${effect} tick ${step.tick}`).toEqual([...step.location]);
      if (trail.kind === "relative") expect(pose.rotation, `${effect} tick ${step.tick} rotation`).toEqual({ pitch: 0, yaw: step.ownerRotation![1], roll: 0 });
    }
  });

  it("spawns the bUseCharacterRotation trail with its scaled offset turned by the owner rotation, before the first physics step puts it on the owner", () => {
    const [, steps] = ownedEffects.find(([effect]) => effect.includes(`/ ${reaRelativeTrailEffectPrefix}`))!;
    const first = steps[0]!;
    expect(pointOf(rotatedLocateEffectOffset(reaRelativeTrailScaledOffset, { pitch: 0, yaw: first.ownerRotation![1], roll: 0 }))).toEqual([...first.before[0]]);
  });

  it("leaves an effect whose owner is gone where the last physics step put it", () => {
    expect(ownerLostEffects.length).toBeGreaterThan(0);
    for (const [effect, steps] of ownerLostEffects) {
      const ordered = [...steps].sort((left, right) => left.tick - right.tick);
      ordered.forEach((step, index) => {
        if (step.ownerLocation !== null || index === 0) return;
        expect(step.location, `${effect} tick ${step.tick}`).toEqual(ordered[index - 1]!.location);
      });
    }
  });
});
