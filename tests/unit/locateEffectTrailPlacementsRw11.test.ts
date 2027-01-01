import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { locateEffectActorSpawn, locateEffectOffsetsOf, locateEffectOwnerPose, locateEffectTrailOf, type LocateEffectPawn } from "../../src/effects/locateEffectSpawns";
import { locateEffectServedOriginZRoundedGap } from "../../src/effects/locateEffectGapNames";
import type { EffectManifest } from "../../src/effects/nativeEffectComponents";
import { spawnSkillDispatchEffectActor } from "../../src/effects/skillDispatchEffectActor";
import { locateEffectScaledOffset, locateEffectSpawnRotation, sourcePlacementPose } from "../../src/effects/skillEffectActorPoses";
import { recordedLocateEffectPlacements, type LocateEffectPlacement } from "../../src/effects/skillEffectPlacements";

const rw11ManifestSha256 = "afdbb0c056869234";
const rw23ManifestSha256 = "2f4f814ba38ad2b5";
const trailerPhysics = 10;

type Triple = readonly [number, number, number];
interface TrailStep {
  readonly case: string; readonly tick: number; readonly dt: number; readonly effect: string; readonly owner: string | null;
  readonly ownerLocation: Triple | null; readonly ownerRotation: Triple | null; readonly location: Triple;
}
interface SpawnFrame {
  readonly rotation: Triple; readonly physics34: number; readonly flags: readonly string[]; readonly relativeTrailOffset68: Triple; readonly trailerPrePivot47c: Triple;
}
interface NotifyOwner {
  readonly who: string; readonly location: Triple; readonly rotation: Triple; readonly radius2f0: number;
}
interface ReaEvent {
  readonly event: string; readonly tick?: number; readonly value?: unknown; readonly returned?: unknown; readonly on?: NotifyOwner; readonly chain?: readonly string[];
}
interface AgentLocateEffectAction {
  readonly object: string; readonly cls: string; readonly EffectClass: string; readonly AttachOn?: number; readonly offset?: Triple;
  readonly bRelativeToCylinder?: boolean; readonly bUseCharacterRotation?: boolean; readonly bSpawnOnTarget?: boolean; readonly bSizeScale?: boolean; readonly bOnMultiTarget?: boolean;
}
interface AgentActions {
  readonly agents: Record<string, Record<string, unknown>>;
}

function pinnedFixture(fileName: string): Buffer {
  const fixture = (name: string) => readFileSync(new URL(`../fixtures/skill-visuals-rw11/${name}`, import.meta.url));
  const manifestBytes = fixture("manifest.json"), bytes = fixture(fileName);
  expect(createHash("sha256").update(manifestBytes).digest("hex").slice(0, rw11ManifestSha256.length)).toBe(rw11ManifestSha256);
  expect(createHash("sha256").update(bytes).digest("hex")).toBe((JSON.parse(manifestBytes.toString("utf8")) as { files: Record<string, string> }).files[fileName]);
  return bytes;
}

const trailSteps = pinnedFixture("trail-steps.jsonl").toString("utf8").trim().split("\n").map(line => JSON.parse(line) as TrailStep);
const spawnFrames = (JSON.parse(pinnedFixture("q4.json").toString("utf8")) as { claims: { fixture: { outputs: { spawnFrame: Record<string, SpawnFrame> } } }[] })
  .claims[0]!.fixture.outputs.spawnFrame;
const reaCases = (JSON.parse(pinnedFixture("events.json").toString("utf8")) as { cases: Record<string, ReaEvent[]> }).cases;
const agentActions = JSON.parse(pinnedFixture("agent-actions.json").toString("utf8")) as AgentActions;
const trailerSpawns = Object.entries(spawnFrames).filter(([, frame]) => frame.physics34 === trailerPhysics);

interface TrailSpawnInputs {
  readonly caseName: string;
  readonly effectName: string;
  readonly frame: SpawnFrame;
  readonly notifyTick: number;
  readonly owner: NotifyOwner;
  readonly placement: LocateEffectPlacement;
}

const stageOfActionList: Readonly<Record<string, string>> = { CastingActions: "CastingActions", ShotActions: "ShotActions" };

function agentActionOf(actionReference: string, effectName: string): { readonly action: AgentLocateEffectAction; readonly sourceStage: string } {
  const [, group, actionObject] = /^SkillAction_LocateEffect Skill\.([^.]+)\.(.+)$/.exec(actionReference)!;
  const matches = Object.entries(agentActions.agents).filter(([agentKey]) => agentKey.toLowerCase().startsWith(`${group!.toLowerCase()}.`)).flatMap(([, agent]) =>
    Object.keys(stageOfActionList).flatMap(sourceStage => ((agent[sourceStage] ?? []) as { readonly Action: AgentLocateEffectAction }[])
      .filter(entry => entry.Action.object.toLowerCase() === actionObject!.toLowerCase() && entry.Action.EffectClass.endsWith(`.${effectName}`))
      .map(entry => ({ action: entry.Action, sourceStage }))));
  expect(new Set(matches.map(match => JSON.stringify(match))).size, actionReference).toBe(1);
  return matches[0]!;
}

function placementOf(action: AgentLocateEffectAction, sourceStage: string, effectChain: readonly string[]): LocateEffectPlacement {
  const { object: _object, cls: _cls, EffectClass, offset, ...fields } = action;
  const chainObjects = [EffectClass, ...effectChain.slice(1).map(name => `Engine.${name}`)];
  const manifest = { schemaVersion: 1, kind: "rw11-agent-action", components: [], resources: {}, textureGraph: [],
    actors: [{ object: EffectClass, effectiveProperties: {} }],
    stages: [{ class: "Engine.SkillAction_LocateEffect", stage: sourceStage, effectObject: EffectClass,
      effectiveProperties: { ...fields, ...offset === undefined ? {} : { offset: { X: offset[0], Y: offset[1], Z: offset[2] } } } }],
    classEnums: chainObjects.map((object, index) => ({ object, superClass: effectChain[index + 1] ?? null })) } satisfies EffectManifest;
  const [read] = recordedLocateEffectPlacements(manifest);
  if (read?.status !== "placed") throw new Error(`${EffectClass} did not decode as a placed LocateEffect.`);
  return read.placement;
}

function trailSpawnInputsOf(spawnKey: string, frame: SpawnFrame): TrailSpawnInputs {
  const separator = spawnKey.lastIndexOf(": "), caseName = spawnKey.slice(0, separator), effectName = spawnKey.slice(separator + 2);
  const events = reaCases[caseName]!;
  const notify = events.find(event => event.event === "LocateEffect::Notify" && String(event.returned).startsWith(`${effectName} `))!;
  const spawned = events.find(event => event.event === "actor spawned" && String(event.value).startsWith(`${effectName} `))!;
  const { action, sourceStage } = agentActionOf(String(notify.value), effectName);
  return { caseName, effectName, frame, notifyTick: notify.tick!, owner: notify.on!, placement: placementOf(action, sourceStage, spawned.chain!) };
}

interface ZOffsetTrailRow {
  readonly case: string; readonly effect: string; readonly owner: string; readonly offset: Triple; readonly mesh: string; readonly originZ: number; readonly drawScale: number;
  readonly zTerm: number; readonly storedIn: "TrailerPrePivot" | "RelativeTrailOffset"; readonly storedValue: Triple;
}

function rw23Fixture(fileName: string): Buffer {
  const fixture = (name: string) => readFileSync(new URL(`../fixtures/trail-origin-rw23/${name}`, import.meta.url));
  const manifestBytes = fixture("manifest.json"), bytes = fixture(fileName);
  expect(createHash("sha256").update(manifestBytes).digest("hex").slice(0, rw23ManifestSha256.length)).toBe(rw23ManifestSha256);
  expect(createHash("sha256").update(bytes).digest("hex")).toBe((JSON.parse(manifestBytes.toString("utf8")) as { files: Record<string, string> }).files[fileName]);
  return bytes;
}

const zOffsetTrailRows = (JSON.parse(rw23Fixture("z-offset-trails.json").toString("utf8")) as { rows: ZOffsetTrailRow[] }).rows;

function skeletalOwnerInCase(caseName: string, who: string) {
  const row = zOffsetTrailRows.find(candidate => candidate.case === caseName && candidate.owner === who);
  return row === undefined ? { meshIdentity: null, drawScale: null, originZ: null } : { meshIdentity: row.mesh, drawScale: row.drawScale, originZ: row.originZ };
}

const pawnOfNotifyOwner = (owner: NotifyOwner, caseName: string): LocateEffectPawn => ({ entityId: owner.who,
  location: { x: owner.location[0], y: owner.location[1], z: owner.location[2] }, collisionRadiusUnits: owner.radius2f0, yawUnits: owner.rotation[1],
  skeletalOwner: skeletalOwnerInCase(caseName, owner.who) });

function notifyOwnerOfCase(caseName: string, who: string): NotifyOwner {
  return reaCases[caseName]!.find(event => event.event === "LocateEffect::Notify" && event.on?.who === who)!.on!;
}

function pawnOfTrailStep(step: TrailStep): LocateEffectPawn {
  const { radius2f0 } = notifyOwnerOfCase(step.case, step.owner!);
  return { entityId: step.owner!, location: { x: step.ownerLocation![0], y: step.ownerLocation![1], z: step.ownerLocation![2] }, collisionRadiusUnits: radius2f0,
    yawUnits: step.ownerRotation![1], skeletalOwner: skeletalOwnerInCase(step.case, step.owner!) };
}

function casterAtTick(inputs: TrailSpawnInputs): LocateEffectPawn {
  if (inputs.owner.who === "caster") return pawnOfNotifyOwner(inputs.owner, inputs.caseName);
  const casterStep = trailSteps.find(step => step.case === inputs.caseName && step.tick === inputs.notifyTick && step.owner === "caster" && step.ownerLocation !== null)!;
  return pawnOfTrailStep(casterStep);
}

interface RunSteps { readonly steps: readonly { readonly label: string; readonly who?: string | null }[] }
const moverOfCase = new Map(["rw11-trail.json", "rw11-turn.json"].flatMap(fileName => (JSON.parse(pinnedFixture(fileName).toString("utf8")) as RunSteps).steps
  .filter(step => "who" in step).map(step => [step.label, step.who ?? null] as const)));
const primaryMovesDuringCase = (caseName: string) => {
  if (!moverOfCase.has(caseName)) throw new Error(`${caseName} has no run step naming its mover.`);
  return moverOfCase.get(caseName) === "primary";
};

function primaryAtTick(inputs: TrailSpawnInputs): LocateEffectPawn | null {
  if (inputs.owner.who === "primary") return pawnOfNotifyOwner(inputs.owner, inputs.caseName);
  return primaryMovesDuringCase(inputs.caseName) ? null : pawnOfNotifyOwner(notifyOwnerOfCase(inputs.caseName, "primary"), inputs.caseName);
}

function momentOf(inputs: TrailSpawnInputs) {
  return { caster: casterAtTick(inputs), targetId: "primary", target: primaryAtTick(inputs) };
}

const zeroNormalized = (values: readonly number[]) => values.map(value => value + 0);
const trailInputs = trailerSpawns.map(([spawnKey, frame]) => ({ spawnKey, inputs: trailSpawnInputsOf(spawnKey, frame) }));
const originIndependent = trailInputs.filter(({ inputs }) => inputs.placement.offset.z === 0);
const originDependent = trailInputs.filter(({ inputs }) => inputs.placement.offset.z !== 0);

describe("LocateEffect trails built from their agent actions through the production placement path, against REA's q4 spawn frames and trail steps", () => {
  it("decodes the 14 trailer spawns from agent-actions.json, 8 with a z offset that needs the owner's mesh Origin.Z and 6 without", () => {
    expect(trailInputs).toHaveLength(14);
    expect(trailInputs.every(({ inputs }) => inputs.placement.attachMethod === "trail")).toBe(true);
    expect(trailInputs.map(({ inputs }) => inputs.placement.useCharacterRotation)).toEqual(trailInputs.map(({ inputs }) => inputs.frame.flags.includes("bRelativeTrail")));
    expect([originIndependent.length, originDependent.length]).toEqual([6, 8]);
  });

  it.each(originIndependent.map(({ spawnKey, inputs }) => [spawnKey, inputs] as const))("builds %s with REA's +0x47c or +0x68 offset and its spawn rotation, naming no Origin.Z gap for a z-zero offset", (_spawnKey, inputs) => {
    const ownerPose = locateEffectOwnerPose(inputs.placement, momentOf(inputs));
    if (ownerPose.status !== "placed") throw new Error(ownerPose.reason);
    const offsets = locateEffectOffsetsOf(inputs.placement, ownerPose.owner, ownerPose.rotation);
    const trail = locateEffectTrailOf(inputs.placement, ownerPose.owner.entityId, ownerPose.rotation, offsets)!;
    expect([...offsets.scaled.gaps, ...offsets.turned.gaps]).toEqual([]);
    if (trail.kind === "relative") {
      expect(zeroNormalized([trail.scaledOffset.x, trail.scaledOffset.y, trail.scaledOffset.z])).toEqual(zeroNormalized(inputs.frame.relativeTrailOffset68));
      return;
    }
    expect(zeroNormalized([trail.turnedOffset.x, trail.turnedOffset.y, trail.turnedOffset.z])).toEqual(zeroNormalized(inputs.frame.trailerPrePivot47c));
    const spawnRotation = locateEffectSpawnRotation(trail.rotation);
    expect([spawnRotation.pitch, spawnRotation.yaw, spawnRotation.roll]).toEqual([...inputs.frame.rotation]);
  });

  it.each(originDependent.map(({ spawnKey, inputs }) => [spawnKey, inputs] as const))("scales %s by offset.z x the owner mesh Origin.Z x DrawScale RW-23 reads (mesh+0x98), the z term REA records", (_spawnKey, inputs) => {
    const owner = pawnOfNotifyOwner(inputs.owner, inputs.caseName);
    const scaled = locateEffectScaledOffset({ offset: inputs.placement.offset, relativeToCylinder: inputs.placement.relativeToCylinder, owner });
    const row = zOffsetTrailRows.find(candidate => candidate.case === inputs.caseName && candidate.effect.startsWith(`${inputs.effectName} `))!;
    expect(scaled).toEqual({ offset: { x: 0, y: 0, z: row.zTerm }, gaps: [locateEffectServedOriginZRoundedGap] });
    expect(row.storedIn).toBe(inputs.placement.useCharacterRotation ? "RelativeTrailOffset" : "TrailerPrePivot");
  });

  it.each(originDependent.filter(({ inputs }) => inputs.placement.useCharacterRotation || !primaryMovesDuringCase(inputs.caseName))
    .map(({ spawnKey, inputs }) => [spawnKey, inputs] as const))("builds %s bit for bit through the production trail, the caster trails turned by the caster-to-target bearing", (_spawnKey, inputs) => {
    const ownerPose = locateEffectOwnerPose(inputs.placement, momentOf(inputs));
    if (ownerPose.status !== "placed") throw new Error(ownerPose.reason);
    const trail = locateEffectTrailOf(inputs.placement, ownerPose.owner.entityId, ownerPose.rotation, locateEffectOffsetsOf(inputs.placement, ownerPose.owner, ownerPose.rotation))!;
    if (trail.kind === "relative") {
      expect(zeroNormalized([trail.scaledOffset.x, trail.scaledOffset.y, trail.scaledOffset.z])).toEqual(zeroNormalized(inputs.frame.relativeTrailOffset68));
      return;
    }
    expect(zeroNormalized([trail.turnedOffset.x, trail.turnedOffset.y, trail.turnedOffset.z])).toEqual(zeroNormalized(inputs.frame.trailerPrePivot47c));
    const spawnRotation = locateEffectSpawnRotation(trail.rotation);
    expect([spawnRotation.pitch, spawnRotation.yaw, spawnRotation.roll]).toEqual([...inputs.frame.rotation]);
  });

  it("misses the native z term by one float32 step on the MFighter rows while the served MeshOrigin is the UEViewer decimal 25.2, and names it", () => {
    const servedFighterOwner = { collisionRadiusUnits: 0, skeletalOwner: { meshIdentity: "Fighter.MFighter_m000_f", drawScale: 1, originZ: 25.2 } };
    const fighterRows = zOffsetTrailRows.filter(row => row.mesh === "Fighter.MFighter_m000_f");
    const servedTerms = fighterRows.map(row => locateEffectScaledOffset({ offset: { x: 0, y: 0, z: row.offset[2] }, relativeToCylinder: true, owner: servedFighterOwner }));
    expect(servedTerms.every(term => term.gaps.includes(locateEffectServedOriginZRoundedGap))).toBe(true);
    expect(fighterRows.filter((row, index) => servedTerms[index]!.offset.z !== row.zTerm).map(row => row.offset[2])).toEqual(Array(15).fill(-1));
  });

  it.each(zOffsetTrailRows.filter(row => !trailInputs.some(({ inputs }) => inputs.caseName === row.case && row.effect.startsWith(`${inputs.effectName} `)))
    .map(row => [`${row.case}: ${row.effect.split(" ")[0]!}`, row] as const))("scales the RW-23 z-offset trail %s to REA's z term from its owner mesh Origin.Z and DrawScale", (_label, row) => {
    const scaled = locateEffectScaledOffset({ offset: { x: row.offset[0], y: row.offset[1], z: row.offset[2] }, relativeToCylinder: true,
      owner: { collisionRadiusUnits: 0, skeletalOwner: { meshIdentity: row.mesh, drawScale: row.drawScale, originZ: row.originZ } } });
    expect(scaled.offset.z).toBe(row.zTerm);
  });

  it.each(originIndependent.map(({ spawnKey, inputs }) => [spawnKey, inputs] as const))("replays %s through the spawned effect actor on every trail step and keeps its pose once the owner is gone (the RW-11 owner-gone trail is static, so locateEffectSpawns proves holding against snapping back)", (spawnKey, inputs) => {
    const separator = spawnKey.lastIndexOf(": ");
    const steps = trailSteps.filter(step => step.case === inputs.caseName && step.effect.startsWith(`${spawnKey.slice(separator + 2)} `)).sort((left, right) => left.tick - right.tick);
    let current = steps[0]!;
    const pawnNow = (entityId: string) => current.owner === entityId && current.ownerLocation !== null ? pawnOfTrailStep(current) : null;
    const read = locateEffectActorSpawn(inputs.placement, { ...momentOf(inputs), castingLifeSeconds: null, elapsedSeconds: 0, pawnNow });
    if (read.status !== "spawn") throw new Error(read.reason);
    const actor = spawnSkillDispatchEffectActor(read.spawn);
    const spawnRotation = read.spawn.spawnRotation;
    if (spawnRotation === null) throw new Error(`${spawnKey} spawned with no rotation.`);
    for (const step of steps) {
      current = step;
      actor.update(step.dt);
      const expected = sourcePlacementPose({ x: step.location[0], y: step.location[1], z: step.location[2] }, spawnRotation).position;
      expect(actor.inspection().location, `${spawnKey} tick ${step.tick}`).toEqual([expected.x, expected.y, expected.z]);
    }
    expect(actor.inspection().trailOwnerLost).toBe(steps.some(step => step.ownerLocation === null));
  });

  it("holds the Ice Bolt target trail at 10902, 94914, -3430.215 for its 434 steps after the target was destroyed", () => {
    const gone = trailSteps.filter(step => step.case === "trail, Ice Bolt, target destroyed" && step.effect.startsWith("el_ice_bolt_ta ") && step.ownerLocation === null);
    expect(gone).toHaveLength(434);
    expect(new Set(gone.map(step => step.location.join(",")))).toEqual(new Set(["10902,94914,-3430.21533203125"]));
    expect(originIndependent.map(({ spawnKey }) => spawnKey)).toContain("trail, Ice Bolt, target destroyed: el_ice_bolt_ta");
  });
});
