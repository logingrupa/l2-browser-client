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
import { skillEffectColdLoadLatencyGap, skillEffectLateAttachGap } from "../../src/effects/skillDispatchEffectActor";
import type { MovementSourceCylinder } from "../../src/runtime/worldMovementWiring";
import { sourcePositionToWorld, type SourcePosition } from "../../src/world/sourceFrame";
import { initTransition, powerStrikeCast, settle, shotTransition, untargetedPowerStrikeCast, wireSounds } from "./support/skillSoundStagesHarness";
import { servedPowerStrikeCastSoundKey, servedPowerStrikeShotSoundKey } from "./support/servedPowerStrikeSkillSoundRowFixture";

const servedManifestSha256 = "909dd1150cd5caa109723f86f9f7ebe054d5b55795f6b22b27a47dbb02cfc6dd";
const servedManifest = parseEffectManifest(JSON.parse(readFileSync(`public/l2/effects/${servedManifestSha256}/manifest.json`, "utf8")));
const servedNpcProfilesPath = "public/l2/npc-profiles/5bb30f9f869b39e0421de07939798bebec094758228db9784ab2c18da3b4096f/manifest.json";
const servedMusverenCollisionRadius = (JSON.parse(readFileSync(servedNpcProfilesPath, "utf8")) as { profiles: { id: string; collisionRadius: number }[] })
  .profiles.find(profile => profile.id === "npc:21622")!.collisionRadius;
const initActorObject = "lineageeffect.s_u002_a", shotActorObject = "lineageeffect.p_u004_a";
const sixtyHertzFrameSeconds = 1 / 60;
const bundles = vi.hoisted(() => ({ manifest: null as EffectManifest | null, failingActor: null as string | null }));
const normalCastEndReleasesReferences = "clear-references-without-destroy-emitters-end-by-lifespan-or-auto-destroy";
const finalizeDropsReferenceCleanup = "drop-reference-init-ends-by-own-lifespan";
const slicesEnded: SkillCastStageTransition = { kind: "ended", atSeconds: 1.7, reason: "slice-end", effectEntries: "released-to-lifespan-or-auto-destroy" };

vi.mock("../../src/effects/nativeEffectComponents", async importOriginal => {
  const original = await importOriginal<typeof import("../../src/effects/nativeEffectComponents")>();
  return { ...original, loadCastSkillEffectBundle: async (): Promise<EffectBundle> => ({ manifest: bundles.manifest!, manifestSha256: servedManifestSha256,
    readResource: async () => { throw new Error("the stub components read no resources"); } }) };
});

vi.mock("../../src/effects/loadEffectComponent", () => ({
  loadEffectComponent: async (scene: Scene, _bundle: EffectBundle, component: EffectComponent): Promise<LoadedEffectComponent> => {
    if (component.actor === bundles.failingActor) throw new Error(`the stub component ${component.object} failed to load`);
    const root = new TransformNode(`stub component ${component.object}`, scene);
    return { root, meshes: [], frames: [], component, record: {} as LoadedEffectComponent["record"], materials: [],
      render: () => 0, compileMaterials: async () => undefined, inspection: () => ({}), dispose: () => root.dispose() };
  },
}));

const releases: (() => void)[] = [];
afterEach(() => { releases.splice(0).reverse().forEach(release => release()); bundles.manifest = null; bundles.failingActor = null; });

type DispatchObservations = Record<"init" | "shot", { placement: Record<string, unknown> }>;

function withObservationsOf(base: EffectManifest, edit: (observations: DispatchObservations) => void): EffectManifest {
  const manifest = structuredClone(base);
  edit((manifest.sourceDispatch as { reviewedObservations: DispatchObservations }).reviewedObservations);
  return manifest;
}

const pc5InitCallWords = { word13: 0, word14: 1 };
const enrolledManifest = withObservationsOf(servedManifest, observations => { observations.init.placement.effectActorEnrollmentWords = pc5InitCallWords; });

function withDispatchObservations(edit: (observations: DispatchObservations) => void): EffectManifest {
  return withObservationsOf(enrolledManifest, edit);
}

function withInitPlacement(edit: (placement: Record<string, unknown>) => void): EffectManifest {
  return withDispatchObservations(observations => { edit(observations.init.placement); });
}

const catalogIndex: NativeCatalogIndex = {
  lookup: key => key === "skill:3:1" ? { status: "converted", key, namedGaps: [], record: { skillId: 3, level: 1,
    effectComponentId: "interlude:skill:3:level:1:raw-source-dispatch" } } : { status: "not-in-catalog", key, reason: "not in catalog" },
  keys: () => ["skill:3:1"],
};

function presentedPowerStrike(manifest: EffectManifest = enrolledManifest) {
  bundles.manifest = structuredClone(manifest);
  const engine = new NullEngine(), scene = new Scene(engine);
  releases.push(() => { scene.dispose(); engine.dispose(); });
  const rig = new TransformNode("caster rig", scene), hand = new TransformNode("Weapon_R_Bone anchor", scene);
  rig.scaling.setAll(2);
  hand.parent = rig;
  hand.position.set(.5, 1, 0);
  const cylinders = new Map<string, MovementSourceCylinder>([
    ["local-player", { location: { x: 0, y: 0, z: 0 }, collisionRadiusUnits: 9, yawUnits: 0 }],
    ["native-musveren", { location: { x: 0, y: 100, z: 0 }, collisionRadiusUnits: servedMusverenCollisionRadius, yawUnits: 0 }],
  ]);
  const runtimeRelease = new AbortController();
  const presentation = createSkillCastPresentation({ scene, catalogIndex, signal: runtimeRelease.signal,
    castSkillIndex: buildCastSkillIndex([{ id: "interlude:skill:3:level:1:raw-source-dispatch", manifestSha256: servedManifestSha256,
      manifest: `/l2/effects/${servedManifestSha256}/manifest.json` }]),
    dispatch: { pawnCylinder: entityId => cylinders.get(entityId) ?? null, pawnSkeletalOwner: () => ({ meshIdentity: null, drawScale: null }),
      rightHandBone: entityId => entityId === "local-player" ? { boneName: "Weapon_R_Bone", anchor: { root: hand, isValid: () => !hand.isDisposed() } } : null } });
  releases.push(() => presentation.dispose());
  const stage = (transition: SkillCastStageTransition, event: SkillCastEvent = powerStrikeCast) => presentation.observeStage({ event, transition });
  const advanceFrames = (frames: number) => { for (let frame = 0; frame < frames; frame += 1) presentation.advance(sixtyHertzFrameSeconds); };
  const actorRoot = (actorObject: string) => scene.transformNodes.find(node => skillEffectActorRootOf(node) === actorObject && !node.isDisposed()) ?? null;
  const lastCast = () => presentation.effectsInspection().lastCast!;
  const actorOf = (actorObject: string) => lastCast().actors.find(actor => actor.actorObject === actorObject)!;
  return { scene, rig, hand, presentation, runtimeRelease, stage, advanceFrames, actorRoot, lastCast, actorOf };
}

function skillEffectActorRootOf(node: TransformNode): string | null {
  const actorObject: unknown = node.metadata?.skillEffectActorObject;
  return typeof actorObject === "string" ? actorObject : null;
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

  it("lists the unported emitter features of the s_u002_a and p_u004_a dispatch actors as Power Strike feature gaps, none for the served records", async () => {
    expect((await presentedPowerStrike().presentation.present(powerStrikeCast)).featureGaps).toEqual([]);
    const withUnportedFeatures = structuredClone(enrolledManifest);
    const componentOf = (object: string) => withUnportedFeatures.components.find(component => component.object === object)!;
    const initMesh = componentOf(`${initActorObject}.MeshEmitter2`), shotMesh = componentOf(`${shotActorObject}.MeshEmitter15`);
    initMesh.properties.UseCollision = initMesh.effectiveProperties.UseCollision = true;
    shotMesh.properties.WeatherEffect = shotMesh.effectiveProperties.WeatherEffect = true;
    expect((await presentedPowerStrike(withUnportedFeatures).presentation.present(powerStrikeCast)).featureGaps).toEqual([
      `${shotActorObject}.MeshEmitter15 emitter-feature-unported:WeatherEffect`, `${initActorObject}.MeshEmitter2 emitter-feature-unported:UseCollision`]);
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

  it("enrolls the init actor in the caster EffectActor references by the pc5 words 13 and 14, names the assumed vfunc+0x2b0 term and the stages whose words are unpublished", async () => {
    const enrolled = presentedPowerStrike();
    await enrolled.presentation.present(powerStrikeCast);
    enrolled.stage(initTransition);
    enrolled.stage(shotTransition);
    await flushLoads();
    expect(enrolled.lastCast().effectActorReferences).toEqual([initActorObject]);
    const enrollmentGapsOf = (actorObject: string) => enrolled.actorOf(actorObject).gaps.filter(gap => gap.startsWith("skill-effect-effect-actor-enrollment"));
    expect(enrollmentGapsOf(initActorObject)).toEqual(["skill-effect-effect-actor-enrollment-caster-vfunc-assumed-nonnull:+0x2b0"]);
    expect(enrollmentGapsOf(shotActorObject)).toEqual(["skill-effect-effect-actor-enrollment-words-unpublished:shot"]);
    const nonZeroWord13 = presentedPowerStrike(withDispatchObservations(observations => {
      observations.init.placement.effectActorEnrollmentWords = { ...pc5InitCallWords, word13: 1 };
    }));
    await nonZeroWord13.presentation.present(powerStrikeCast);
    nonZeroWord13.stage(initTransition);
    expect(nonZeroWord13.lastCast().effectActorReferences).toEqual([]);
    expect(nonZeroWord13.actorOf(initActorObject).gaps.filter(gap => gap.startsWith("skill-effect-effect-actor-enrollment"))).toEqual([]);
    const unpublished = presentedPowerStrike(servedManifest);
    await unpublished.presentation.present(powerStrikeCast);
    unpublished.stage(initTransition);
    expect(unpublished.lastCast().effectActorReferences).toEqual([]);
    expect(unpublished.actorOf(initActorObject).gaps).toContain("skill-effect-effect-actor-enrollment-words-unpublished:init");
  });

  it("keeps the init reference at Finalize while cleanupOnFinalize is the superseded destroy value and only drops it once the drop value is published", async () => {
    const superseded = presentedPowerStrike();
    await superseded.presentation.present(powerStrikeCast);
    superseded.stage(initTransition);
    superseded.stage(shotTransition);
    await flushLoads();
    expect(superseded.lastCast().effectActorReferences).toEqual([initActorObject]);
    expect(superseded.lastCast().gaps).toContain("skill-effect-finalize-cleanup-superseded-unapplied:destroy-bone-attached");
    expect(superseded.actorOf(initActorObject)).toMatchObject({ status: "playing", end: null });
    const published = presentedPowerStrike(withInitPlacement(placement => { placement.cleanupOnFinalize = finalizeDropsReferenceCleanup; }));
    await published.presentation.present(powerStrikeCast);
    published.stage(initTransition);
    published.stage(shotTransition);
    await flushLoads();
    expect(published.lastCast().effectActorReferences).toEqual([]);
    expect(published.lastCast().gaps).not.toContain("skill-effect-finalize-cleanup-superseded-unapplied:destroy-bone-attached");
    published.stage(slicesEnded);
    published.advanceFrames(1);
    expect(published.actorOf(initActorObject)).toMatchObject({ status: "playing", end: null });
    await published.presentation.present({ ...powerStrikeCast });
    expect(published.presentation.effectsInspection().liveActors).toBe(2);
    expect(published.presentation.effectsInspection().lastCast).toMatchObject({ cast: 2, actors: [] });
  });

  it("keeps the init reference at a normal cast end while normalCastEndCleanup is unpublished and drops it once published", async () => {
    const unpublished = presentedPowerStrike();
    await unpublished.presentation.present(powerStrikeCast);
    unpublished.stage(initTransition);
    unpublished.stage(slicesEnded);
    await flushLoads();
    expect(unpublished.lastCast().effectActorReferences).toEqual([initActorObject]);
    expect(unpublished.lastCast().gaps).toContain("skill-effect-normal-cast-end-cleanup-unpublished");
    const published = presentedPowerStrike(withInitPlacement(placement => { placement.normalCastEndCleanup = normalCastEndReleasesReferences; }));
    await published.presentation.present(powerStrikeCast);
    published.stage(initTransition);
    published.stage(slicesEnded);
    await flushLoads();
    expect(published.lastCast().effectActorReferences).toEqual([]);
    expect(published.lastCast().gaps).not.toContain("skill-effect-normal-cast-end-cleanup-unpublished");
    expect(published.actorOf(initActorObject)).toMatchObject({ status: "playing", end: null });
  });

  it("releases the references of a superseded cast by Clear without destroying its emitters, which then end by their own LifeSpan", async () => {
    const twoInitActors = structuredClone(enrolledManifest);
    twoInitActors.actors.find(actor => actor.object === shotActorObject)!.dispatchStages = ["init"];
    const { scene, presentation, stage, advanceFrames, lastCast } = presentedPowerStrike(twoInitActors);
    await presentation.present(powerStrikeCast);
    stage(initTransition);
    await flushLoads();
    expect(lastCast().effectActorReferences).toEqual([shotActorObject, initActorObject]);
    const destroyed: string[] = [];
    scene.onTransformNodeRemovedObservable.add(node => { const actorObject = skillEffectActorRootOf(node); if (actorObject !== null) destroyed.push(actorObject); });
    await presentation.present({ ...powerStrikeCast });
    expect(destroyed).toEqual([]);
    expect(presentation.effectsInspection().liveActors).toBe(2);
    expect(lastCast().gaps).toContain("skill-effect-superseding-cast-receive-path-untraced:MagicStop-or-MagicCancel-before-SetMagicInfo");
    advanceFrames(64);
    expect(destroyed).not.toContain(initActorObject);
    advanceFrames(1);
    expect([...destroyed].sort()).toEqual([initActorObject, shotActorObject].sort());
    expect(presentation.effectsInspection().liveActors).toBe(0);
  });

  it("counts the frames a queued init stage waited for its bundle in the LifeSpan ticks", async () => {
    const { presentation, stage, advanceFrames, actorOf } = presentedPowerStrike();
    const presented = presentation.present(powerStrikeCast);
    stage(initTransition);
    advanceFrames(3);
    await presented;
    await flushLoads();
    let remainingSeconds = Math.fround(1.08);
    for (let frame = 0; frame < 3; frame += 1) remainingSeconds = Math.fround(remainingSeconds - Math.fround(sixtyHertzFrameSeconds));
    expect(actorOf(initActorObject).lifeSpan).toMatchObject({ ticks: 3, remainingSeconds });
  });

  it("stops counting an actor whose playback failed as live before the next frame", async () => {
    bundles.failingActor = initActorObject;
    const { presentation, stage, actorOf } = presentedPowerStrike();
    await presentation.present(powerStrikeCast);
    stage(initTransition);
    await flushLoads();
    expect(actorOf(initActorObject)).toMatchObject({ status: "destroyed", end: "playback-failed" });
    expect(presentation.effectsInspection().liveActors).toBe(0);
  });

  it("releases the shot and the init actor unreferenced by Finalize with their playbacks when the presentation is disposed", async () => {
    const { scene, presentation, stage, actorRoot, actorOf } = presentedPowerStrike(withInitPlacement(placement => {
      placement.cleanupOnFinalize = finalizeDropsReferenceCleanup;
    }));
    await presentation.present(powerStrikeCast);
    stage(initTransition);
    stage(shotTransition);
    await flushLoads();
    expect(presentation.effectsInspection().lastCast!.effectActorReferences).toEqual([]);
    expect([actorRoot(initActorObject), actorRoot(shotActorObject)].every(root => root !== null)).toBe(true);
    presentation.dispose();
    expect(scene.transformNodes.filter(node => node.name.startsWith("Emitter actor playback: ") && !node.isDisposed())).toEqual([]);
    expect([actorOf(initActorObject).end, actorOf(shotActorObject).end]).toEqual(["presentation-released", "presentation-released"]);
    expect(presentation.effectsInspection()).toMatchObject({ liveActors: 0, lastCast: { status: "released" } });
  });

  it("releases the actors of a superseded cast that still play by their own LifeSpan when the presentation is disposed", async () => {
    const { scene, presentation, stage } = presentedPowerStrike();
    await presentation.present(powerStrikeCast);
    stage(initTransition);
    stage(shotTransition);
    await flushLoads();
    const destroyed: string[] = [];
    scene.onTransformNodeRemovedObservable.add(node => { const actorObject = skillEffectActorRootOf(node); if (actorObject !== null) destroyed.push(actorObject); });
    await presentation.present({ ...powerStrikeCast });
    expect(presentation.effectsInspection().liveActors).toBe(2);
    expect(destroyed).toEqual([]);
    presentation.dispose();
    expect([...destroyed].sort()).toEqual([initActorObject, shotActorObject].sort());
    expect(scene.transformNodes.filter(node => node.name.startsWith("Emitter actor playback: ") && !node.isDisposed())).toEqual([]);
    expect(presentation.effectsInspection()).toMatchObject({ liveActors: 0, lastCast: { cast: 2, status: "released" } });
  });

  it("disposes a playback that finishes loading after the presentation was disposed", async () => {
    const { scene, presentation, stage, actorOf } = presentedPowerStrike();
    await presentation.present(powerStrikeCast);
    stage(initTransition);
    presentation.dispose();
    await flushLoads();
    expect(scene.transformNodes.filter(node => node.name.startsWith("Emitter actor playback: ") && !node.isDisposed())).toEqual([]);
    expect(actorOf(initActorObject)).toMatchObject({ status: "destroyed", end: "presentation-released" });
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

  it("names the cold load latency of each actor of a first cast whose stages fire before its prepared playbacks are ready", async () => {
    const { presentation, stage, actorOf } = presentedPowerStrike();
    await presentation.present(powerStrikeCast);
    stage(initTransition);
    stage(shotTransition);
    expect([actorOf(initActorObject).status, actorOf(shotActorObject).status]).toEqual(["loading", "loading"]);
    await flushLoads();
    for (const actorObject of [initActorObject, shotActorObject]) {
      expect(actorOf(actorObject)).toMatchObject({ status: "playing", playbackLoad: "cold", playbackAttachedAfterSeconds: 0 });
      expect(actorOf(actorObject).gaps).toContain(skillEffectColdLoadLatencyGap);
    }
  });

  it("spawns s_u002_a and p_u004_a of a warm second cast with prepared playbacks that draw particles on their stage frames", async () => {
    const { presentation, stage, advanceFrames, actorRoot, actorOf } = presentedPowerStrike();
    await presentation.present(powerStrikeCast);
    stage(initTransition);
    stage(shotTransition);
    await flushLoads();
    advanceFrames(120);
    expect(presentation.effectsInspection()).toMatchObject({ liveActors: 0, preparedActorPlaybacks: [shotActorObject, initActorObject].sort() });
    const warmCast = { ...powerStrikeCast };
    await presentation.present(warmCast);
    stage(initTransition, warmCast);
    expect(actorOf(initActorObject)).toMatchObject({ status: "playing", playbackLoad: "prepared", playbackAttachedAfterSeconds: 0 });
    advanceFrames(1);
    expect(actorOf(initActorObject).particles.peakLiveParticles).toBeGreaterThan(0);
    expect(actorRoot(initActorObject)!.isEnabled()).toBe(true);
    stage(shotTransition, warmCast);
    expect(actorOf(shotActorObject)).toMatchObject({ status: "playing", playbackLoad: "prepared", playbackAttachedAfterSeconds: 0 });
    advanceFrames(1);
    expect(actorOf(shotActorObject).particles.peakLiveParticles).toBeGreaterThan(0);
    expect(actorRoot(shotActorObject)!.isEnabled()).toBe(true);
    const warmGaps = presentation.effectsInspection().lastCast!.actors.flatMap(actor => actor.gaps);
    expect(warmGaps).not.toContain(skillEffectColdLoadLatencyGap);
    expect(warmGaps).not.toContain(skillEffectLateAttachGap);
  });

  it("names the late attach of a prepared playback whose cast placements arrive after its stage fired and the cast clock stepped", async () => {
    const { presentation, stage, advanceFrames, actorOf } = presentedPowerStrike();
    await presentation.present(powerStrikeCast);
    await flushLoads();
    const laterCast = { ...powerStrikeCast };
    const presented = presentation.present(laterCast);
    stage(initTransition, laterCast);
    advanceFrames(1);
    await presented;
    expect(actorOf(initActorObject)).toMatchObject({ status: "playing", playbackLoad: "prepared", playbackAttachedAfterSeconds: sixtyHertzFrameSeconds });
    expect(actorOf(initActorObject).gaps).toContain(skillEffectLateAttachGap);
    expect(actorOf(initActorObject).gaps).not.toContain(skillEffectColdLoadLatencyGap);
  });

  it("releases the prepared playbacks of every bundle when the runtime releases the presentation", async () => {
    const { scene, presentation, runtimeRelease } = presentedPowerStrike();
    await presentation.present(powerStrikeCast);
    await flushLoads();
    const preparedRoots = scene.transformNodes.filter(node => node.name.startsWith("Emitter actor playback: ") && !node.isDisposed());
    expect(preparedRoots.map(node => node.name).sort()).toEqual([`Emitter actor playback: ${shotActorObject}`, `Emitter actor playback: ${initActorObject}`].sort());
    runtimeRelease.abort();
    expect(preparedRoots.every(node => node.isDisposed())).toBe(true);
    expect(presentation.effectsInspection().preparedActorPlaybacks).toEqual([]);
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

  it("skips the stage 1 sound when s_u002_a does not spawn on a caster without a right hand bone, and plays stage 2 on the caster", async () => {
    const { presentation, stage } = presentedPowerStrike();
    const handlessCast: SkillCastEvent = { ...powerStrikeCast, casterId: "native-musveren", targetId: "local-player" };
    const { sounds, voices, cast, stage: soundStage } = wireSounds({ casterId: handlessCast.casterId,
      initEffectActorFollower: event => presentation.initEffectActorFollower(event) });
    cast(handlessCast);
    await presentation.present(handlessCast);
    await settle();
    stage(initTransition, handlessCast);
    soundStage(initTransition, handlessCast);
    soundStage(shotTransition, handlessCast);
    expect(voices.map(voice => voice.key)).toEqual([servedPowerStrikeShotSoundKey]);
    expect(sounds.inspection().lastCast?.gaps).toEqual([
      `skill-sound-stage-skipped:init-effect-actor-not-spawned:stage-1:${initActorObject}:skill-effect-anchor-unavailable:caster.RightHandBone`]);
  });

  it("holds the stage 1 sound until the placements are ready and s_u002_a spawns, and names an absent presentation as a failed spawn", async () => {
    const { presentation, stage } = presentedPowerStrike();
    const { voices, cast, stage: soundStage, sounds } = wireSounds({ initEffectActorFollower: event => presentation.initEffectActorFollower(event) });
    cast();
    const presented = presentation.present(powerStrikeCast);
    stage(initTransition);
    soundStage(initTransition);
    expect(presentation.initEffectActorFollower(powerStrikeCast)()).toEqual({ status: "spawn-pending" });
    await presented;
    await settle();
    sounds.update();
    expect(voices.map(voice => voice.key)).toEqual([servedPowerStrikeCastSoundKey]);
    expect(presentation.initEffectActorFollower({ ...powerStrikeCast, level: 2 })())
      .toEqual({ status: "spawn-failed", reason: "skill-effect-init-actor-presentation-absent" });
  });
});
