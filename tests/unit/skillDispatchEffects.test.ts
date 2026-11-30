import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import type { SkillCastStageTransition } from "../../src/animation/skillCastStageRunner";
import type { NativeCatalogIndex } from "../../src/assets/native/nativeCatalogIndex";
import { buildCastSkillIndex } from "../../src/effects/castSkillIndex";
import type { LoadedEffectComponent } from "../../src/effects/loadEffectComponent";
import { parseEffectManifest, type EffectBundle, type EffectComponent, type EffectManifest } from "../../src/effects/nativeEffectComponents";
import { createSkillCastPresentation, type SkillCastEvent } from "../../src/effects/skillCastPresentation";
import type { SkillCastPawnCylinder } from "../../src/effects/skillDispatchEffectCast";
import { sourcePositionToWorld, type SourcePosition } from "../../src/world/sourceFrame";
import { initTransition, powerStrikeCast, shotTransition, untargetedPowerStrikeCast, wireSounds } from "./support/skillSoundStagesHarness";

const servedManifestSha256 = "909dd1150cd5caa109723f86f9f7ebe054d5b55795f6b22b27a47dbb02cfc6dd";
const servedManifest = parseEffectManifest(JSON.parse(readFileSync(`public/l2/effects/${servedManifestSha256}/manifest.json`, "utf8")));
const servedNpcProfilesPath = "public/l2/npc-profiles/5bb30f9f869b39e0421de07939798bebec094758228db9784ab2c18da3b4096f/manifest.json";
const servedMusverenCollisionRadius = (JSON.parse(readFileSync(servedNpcProfilesPath, "utf8")) as { profiles: { id: string; collisionRadius: number }[] })
  .profiles.find(profile => profile.id === "npc:21622")!.collisionRadius;
const initActorObject = "lineageeffect.s_u002_a", shotActorObject = "lineageeffect.p_u004_a";
const sixtyHertzFrameSeconds = 1 / 60;
const bundles = vi.hoisted(() => ({ manifest: null as EffectManifest | null }));

vi.mock("../../src/effects/nativeEffectComponents", async importOriginal => {
  const original = await importOriginal<typeof import("../../src/effects/nativeEffectComponents")>();
  return { ...original, loadCastSkillEffectBundle: async (): Promise<EffectBundle> => ({ manifest: bundles.manifest!, manifestSha256: servedManifestSha256,
    readResource: async () => { throw new Error("the stub components read no resources"); } }) };
});

vi.mock("../../src/effects/loadEffectComponent", () => ({
  loadEffectComponent: async (scene: Scene, _bundle: EffectBundle, component: EffectComponent): Promise<LoadedEffectComponent> => {
    const root = new TransformNode(`stub component ${component.object}`, scene);
    return { root, meshes: [], frames: [], component, record: {} as LoadedEffectComponent["record"], materials: [],
      render: () => 0, inspection: () => ({}), dispose: () => root.dispose() };
  },
}));

const releases: (() => void)[] = [];
afterEach(() => { releases.splice(0).reverse().forEach(release => release()); bundles.manifest = null; });

const catalogIndex: NativeCatalogIndex = {
  lookup: key => key === "skill:3:1" ? { status: "converted", key, namedGaps: [], record: { skillId: 3, level: 1,
    effectComponentId: "interlude:skill:3:level:1:raw-source-dispatch" } } : { status: "not-in-catalog", key, reason: "not in catalog" },
  keys: () => ["skill:3:1"],
};

function presentedPowerStrike(manifest: EffectManifest = servedManifest) {
  bundles.manifest = structuredClone(manifest);
  const engine = new NullEngine(), scene = new Scene(engine);
  releases.push(() => { scene.dispose(); engine.dispose(); });
  const rig = new TransformNode("caster rig", scene), hand = new TransformNode("Weapon_R_Bone anchor", scene);
  rig.scaling.setAll(2);
  hand.parent = rig;
  hand.position.set(.5, 1, 0);
  const cylinders = new Map<string, SkillCastPawnCylinder>([
    ["local-player", { location: sourcePositionToWorld({ x: 0, y: 0, z: 0 }), collisionRadius: 9 }],
    ["native-musveren", { location: sourcePositionToWorld({ x: 0, y: 100, z: 0 }), collisionRadius: servedMusverenCollisionRadius }],
  ]);
  const presentation = createSkillCastPresentation({ scene, catalogIndex, signal: new AbortController().signal, anchors: () => null,
    castSkillIndex: buildCastSkillIndex([{ id: "interlude:skill:3:level:1:raw-source-dispatch", manifestSha256: servedManifestSha256,
      manifest: `/l2/effects/${servedManifestSha256}/manifest.json` }]),
    dispatch: { pawnCylinder: entityId => cylinders.get(entityId) ?? null,
      rightHandBone: entityId => entityId === "local-player" ? { boneName: "Weapon_R_Bone", anchor: { root: hand, isValid: () => !hand.isDisposed() } } : null } });
  releases.push(() => presentation.dispose());
  const stage = (transition: SkillCastStageTransition, event: SkillCastEvent = powerStrikeCast) => presentation.observeStage({ event, transition });
  const advanceFrames = (frames: number) => { for (let frame = 0; frame < frames; frame += 1) presentation.advance(sixtyHertzFrameSeconds); };
  const actorRoot = (actorObject: string) => scene.transformNodes.find(node => node.name === `Emitter actor playback: ${actorObject}` && !node.isDisposed()) ?? null;
  const lastCast = () => presentation.effectsInspection().lastCast!;
  const actorOf = (actorObject: string) => lastCast().actors.find(actor => actor.actorObject === actorObject)!;
  return { scene, rig, hand, presentation, stage, advanceFrames, actorRoot, lastCast, actorOf };
}

function flushLoads(): Promise<void> {
  return new Promise(resolve => { setTimeout(resolve, 0); });
}

function handWorldPosition(hand: TransformNode): Vector3 {
  return hand.computeWorldMatrix(true).getTranslation();
}

describe("skill cast dispatch effects", () => {
  it("lists s_u002_a and p_u004_a as dispatch-stage placements instead of skill-effect-placement-unresolved", async () => {
    const { presentation } = presentedPowerStrike();
    const inspection = await presentation.present(powerStrikeCast);
    expect(inspection.notDrawn).toEqual([]);
    expect(inspection.emitterActors).toBe(2);
    expect(inspection.placements.map(placement => [placement.actorObject, placement.source, placement.side, placement.sourceStage])).toEqual([
      [shotActorObject, "dispatch-stage", "target", "shot"], [initActorObject, "dispatch-stage", "caster", "init"]]);
  });

  it("attaches the init actor to the caster Weapon_R_Bone, follows the bone each frame and applies neither the bone scale nor DrawScale", async () => {
    const { presentation, hand, stage, advanceFrames, actorRoot, actorOf } = presentedPowerStrike();
    await presentation.present(powerStrikeCast);
    stage(initTransition);
    await flushLoads();
    const root = actorRoot(initActorObject)!;
    expect(root.position.asArray()).toEqual(handWorldPosition(hand).asArray());
    hand.position.set(1.5, 2, -1);
    advanceFrames(1);
    expect(root.position.subtract(handWorldPosition(hand)).length()).toBeLessThan(1e-6);
    expect(root.parent).toBeNull();
    root.computeWorldMatrix(true);
    expect(root.absoluteScaling.asArray()).toEqual([1, 1, 1]);
    expect(actorOf(initActorObject)).toMatchObject({ stage: "init", status: "playing", spawnLocation: [0, 0, 0], drawScaleAppliedToParticles: false,
      attachBone: { boneName: "Weapon_R_Bone", fixtureBoneName: "Weapon_R_Bone", fixtureBoneIndex: 33, lost: false } });
  });

  it("destroys the init actor by its LifeSpan on step 65 at 60 Hz for ShotTime 1.08 and keeps the authored lifetimes while the adjust gate is unpublished", async () => {
    const { presentation, stage, advanceFrames, actorRoot, actorOf } = presentedPowerStrike();
    await presentation.present(powerStrikeCast);
    stage(initTransition);
    await flushLoads();
    advanceFrames(64);
    expect(actorOf(initActorObject)).toMatchObject({ status: "playing", lifeSpan: { initialSeconds: Math.fround(1.08), ticks: 64 } });
    advanceFrames(1);
    expect(actorOf(initActorObject)).toMatchObject({ status: "destroyed", end: "life-span", lifeSpan: { ticks: 65 },
      adjustLife: { status: "gate-unpublished", reason: "skill-effect-adjust-life-gate-unpublished" } });
    expect(actorRoot(initActorObject)).toBeNull();
    expect(presentation.effectsInspection().liveActors).toBe(0);
  });

  it("places p_u004_a at target - forward * R / 2 with the caster-to-target rotation for the served Musveren radius, unattached", async () => {
    const { presentation, stage, actorRoot, actorOf } = presentedPowerStrike();
    await presentation.present(powerStrikeCast);
    stage(initTransition);
    stage(shotTransition);
    await flushLoads();
    expect(servedMusverenCollisionRadius).toBe(18);
    const shot = actorOf(shotActorObject);
    expect(shot).toMatchObject({ stage: "shot", attachBone: null, lifeSpan: null, spawnRotation: { pitch: 0, yaw: 16383, roll: 0 } });
    expect(shot.spawnLocation[0]).toBeCloseTo(-0.0034514565, 9);
    expect(shot.spawnLocation.slice(1)).toEqual([91, 0]);
    const root = actorRoot(shotActorObject)!, worldLocation = sourcePositionToWorld({ x: shot.spawnLocation[0], y: 91, z: 0 } satisfies SourcePosition);
    expect(root.position.subtract(new Vector3(worldLocation.x, worldLocation.y, worldLocation.z)).length()).toBeLessThan(1e-9);
    const forward = Vector3.TransformNormal(Vector3.Right(), root.computeWorldMatrix(true));
    expect(forward.x).toBeCloseTo(0.00038349518, 6);
    expect(forward.z).toBeCloseTo(1, 6);
  });

  it("keeps the init actor alive through Finalize, which only drops its reference, and through the normal cast end", async () => {
    const { presentation, stage, advanceFrames, lastCast, actorOf } = presentedPowerStrike();
    await presentation.present(powerStrikeCast);
    stage(initTransition);
    await flushLoads();
    expect(lastCast().effectActorReferences).toEqual([initActorObject]);
    stage(shotTransition);
    expect(lastCast().effectActorReferences).toEqual([]);
    stage({ kind: "ended", atSeconds: 1.7, reason: "slice-end", effectEntries: "released-to-lifespan-or-auto-destroy" });
    advanceFrames(1);
    expect(actorOf(initActorObject)).toMatchObject({ status: "playing", end: null });
    expect(lastCast().gaps).toContain("skill-effect-normal-cast-end-cleanup-unpublished");
    await presentation.present({ ...powerStrikeCast });
    expect(presentation.effectsInspection().liveActors).toBe(2);
    expect(presentation.effectsInspection().lastCast).toMatchObject({ cast: 2, actors: [] });
  });

  it("cancels the referenced init entries of a superseded cast from the last to the first", async () => {
    const twoInitActors = structuredClone(servedManifest);
    twoInitActors.actors.find(actor => actor.object === shotActorObject)!.dispatchStages = ["init"];
    const { scene, presentation, stage, lastCast } = presentedPowerStrike(twoInitActors);
    await presentation.present(powerStrikeCast);
    stage(initTransition);
    await flushLoads();
    expect(lastCast().effectActorReferences).toEqual([shotActorObject, initActorObject]);
    const destroyed: string[] = [];
    scene.onTransformNodeRemovedObservable.add(node => { if (node.name.startsWith("Emitter actor playback: ")) destroyed.push(node.name.slice(24)); });
    await presentation.present({ ...powerStrikeCast });
    expect(destroyed).toEqual([initActorObject, shotActorObject]);
  });

  it("spawns nothing for a superseded cast's late stage or for an untargeted cast whose stages never start", async () => {
    const { presentation, stage } = presentedPowerStrike();
    await presentation.present(powerStrikeCast);
    const newer = { ...powerStrikeCast };
    await presentation.present(newer);
    stage(initTransition, powerStrikeCast);
    await presentation.present(untargetedPowerStrikeCast);
    presentation.observeStage({ event: untargetedPowerStrikeCast, stagesUnavailable: "skill-cast-init-refused:untargeted" });
    await flushLoads();
    expect(presentation.effectsInspection()).toMatchObject({ casts: 3, liveActors: 0, lastCast: { cast: 3, actors: [] } });
  });

  it("starts the stage 1 sound at the caster Location, follows the init actor and keeps its last position once the actor is gone", async () => {
    const { presentation, hand, stage, advanceFrames } = presentedPowerStrike();
    const { sounds, voices, cast, stage: soundStage } = wireSounds({ initEffectActorFollower: event => presentation.initEffectActorFollower(event) });
    cast();
    await presentation.present(powerStrikeCast);
    stage(initTransition);
    await flushLoads();
    soundStage(initTransition);
    const [castVoice] = voices;
    expect(castVoice!.options.position).toEqual([1, 2, 3]);
    sounds.update();
    expect(castVoice!.positions.at(-1)).toEqual(handWorldPosition(hand).asArray());
    advanceFrames(65);
    const lastFollowed = handWorldPosition(hand).asArray();
    hand.position.set(4, 4, 4);
    sounds.update();
    expect(castVoice!.positions.at(-1)).toEqual(lastFollowed);
  });
});
