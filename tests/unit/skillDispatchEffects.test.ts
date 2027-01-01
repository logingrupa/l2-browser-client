import { afterEach, describe, expect, it, vi } from "vitest";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { SkillCastStageTransition } from "../../src/animation/skillCastStageRunner";
import { skillEffectColdLoadLatencyGap, skillEffectLateAttachGap } from "../../src/effects/skillDispatchEffectActor";
import { skillEffectActorAnimByOwnerUnportedGap } from "../../src/effects/skillDispatchEffectCast";
import { skillEffectAttachPlacementPreviousFrameDrawGap, skillEffectAttachPlacementResumptionUntestedGap, skillEffectBoneAttachOpenGaps } from "../../src/effects/locateEffectGapNames";
import { sourcePositionToWorld, type SourcePosition } from "../../src/world/sourceFrame";
import { renderedStubPresentations, stubbedPowerStrikeBundles } from "./support/powerStrikeDispatchEffectStubs";
import {
  actorLocationFrameOf, enrolledPowerStrikeManifest, flushLoads, handWorldPosition, initActorObject, pc5InitCallWords, presentedPowerStrike, releasePresentedPowerStrikes, servedMusverenCollisionRadius,
  servedPowerStrikeManifest, shotActorObject, sixtyHertzFrameSeconds, skillEffectActorRootOf, withDispatchObservations, withInitPlacement,
} from "./support/powerStrikeDispatchPresentationHarness";
import { initTransition, powerStrikeCast, shotTransition, untargetedPowerStrikeCast } from "./support/skillSoundStagesHarness";
import { supersedingCastRw12Answer } from "../../src/animation/skillCastNativeActionStopGaps";
import { skillCastPacketKeepsRunningCastReason } from "../../src/effects/skillCastPresentation";

const normalCastEndReleasesReferences = "clear-references-without-destroy-emitters-end-by-lifespan-or-auto-destroy";
const finalizeDropsReferenceCleanup = "drop-reference-init-ends-by-own-lifespan";
const slicesEnded: SkillCastStageTransition = { kind: "ended", atSeconds: 1.7, reason: "slice-end", effectEntries: "released-to-lifespan-or-auto-destroy" };

vi.mock("../../src/effects/nativeEffectComponents", async importOriginal => {
  const [original, stubs] = await Promise.all([importOriginal<typeof import("../../src/effects/nativeEffectComponents")>(),
    import("./support/powerStrikeDispatchEffectStubs")]);
  return { ...original, loadCastSkillEffectBundle: stubs.loadStubbedPowerStrikeEffectBundle };
});

vi.mock("../../src/effects/loadEffectComponent", async () => ({
  loadEffectComponent: (await import("./support/powerStrikeDispatchEffectStubs")).loadStubbedEffectComponent,
}));

afterEach(releasePresentedPowerStrikes);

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
    const withUnportedFeatures = structuredClone(enrolledPowerStrikeManifest);
    const componentOf = (object: string) => withUnportedFeatures.components.find(component => component.object === object)!;
    const initMesh = componentOf(`${initActorObject}.MeshEmitter2`), shotMesh = componentOf(`${shotActorObject}.MeshEmitter15`);
    initMesh.properties.UseCollision = initMesh.effectiveProperties.UseCollision = true;
    shotMesh.properties.WeatherEffect = shotMesh.effectiveProperties.WeatherEffect = true;
    expect((await presentedPowerStrike(withUnportedFeatures).presentation.present(powerStrikeCast)).featureGaps).toEqual([
      `${shotActorObject}.MeshEmitter15 emitter-feature-unported:WeatherEffect`, `${initActorObject}.MeshEmitter2 emitter-feature-unported:UseCollision`]);
  });

  it("attaches the init actor to the caster Weapon_R_Bone, places it on the drawn bone after each emitter update and applies neither the bone scale nor DrawScale", async () => {
    const { presentation, hand, stage, advanceFrames, actorRoot, actorOf } = presentedPowerStrike();
    await presentation.present(powerStrikeCast);
    stage(initTransition);
    await flushLoads();
    const root = actorRoot(initActorObject)!, actorLocationFrame = actorLocationFrameOf(root);
    expect(actorOf(initActorObject).location).toEqual(handWorldPosition(hand).asArray());
    expect(actorLocationFrame.position.subtract(handWorldPosition(hand)).length()).toBeLessThan(1e-9);
    hand.position.set(1.5, 2, -1);
    advanceFrames(1);
    expect(actorLocationFrame.position.subtract(handWorldPosition(hand)).length()).toBeLessThan(1e-6);
    expect(root.parent).toBeNull();
    expect(root.computeWorldMatrix(true).isIdentity()).toBe(true);
    expect(actorLocationFrame.computeWorldMatrix(true).getRotationMatrix().isIdentity()).toBe(true);
    expect(actorLocationFrame.absoluteScaling.asArray()).toEqual([1, 1, 1]);
    expect(actorOf(initActorObject)).toMatchObject({ stage: "init", status: "playing", spawnLocation: [0, 0, 0], drawScaleAppliedToParticles: false,
      attachBone: { boneName: "Weapon_R_Bone", fixtureBoneName: "Weapon_R_Bone", fixtureBoneIndex: 33, lost: false } });
  });

  it("places the init actor once more after the caster's last draw, reading the bone late by a frame (named gap), then keeps it while the caster is not drawn, and names the open attach rules (RW-22 q1 unresolved[3] and [4])", async () => {
    const { presentation, hand, stage, advanceFrames, casterLeavesView, actorRoot, actorOf } = presentedPowerStrike();
    await presentation.present(powerStrikeCast);
    stage(initTransition);
    await flushLoads();
    advanceFrames(1);
    casterLeavesView();
    hand.position.set(1.5, 2, -1);
    advanceFrames(1);
    const actorLocationFrame = actorLocationFrameOf(actorRoot(initActorObject)!), latePlacedHand = handWorldPosition(hand).clone();
    expect(actorLocationFrame.position.subtract(latePlacedHand).length()).toBeLessThan(1e-6);
    expect(actorOf(initActorObject).attachBone).toMatchObject({ ownerUndrawnUpdates: 0 });
    hand.position.set(3, 1, 0);
    advanceFrames(2);
    expect(actorLocationFrame.position.subtract(latePlacedHand).length()).toBeLessThan(1e-6);
    expect(actorOf(initActorObject)).toMatchObject({ status: "playing", attachBone: { lost: false, ownerUndrawnUpdates: 2 } });
    expect(actorOf(initActorObject).gaps).toEqual(expect.arrayContaining([...skillEffectBoneAttachOpenGaps, skillEffectAttachPlacementPreviousFrameDrawGap,
      skillEffectAttachPlacementResumptionUntestedGap]));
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

  it("places p_u004_a at target - forward * R / 2 with the caster-to-target rotation for the served Musveren radius, unattached, and draws its emitters with that rotation", async () => {
    const { presentation, stage, actorRoot, actorOf, advanceFrames } = presentedPowerStrike();
    await presentation.present(powerStrikeCast);
    stage(initTransition);
    stage(shotTransition);
    await flushLoads();
    advanceFrames(1);
    expect(servedMusverenCollisionRadius).toBe(18);
    const shot = actorOf(shotActorObject);
    expect(shot).toMatchObject({ stage: "shot", attachBone: null, lifeSpan: null, spawnRotation: { pitch: 0, yaw: 16383, roll: 0 } });
    expect(shot.spawnLocation[0]).toBeCloseTo(-0.0034514565, 9);
    expect(shot.spawnLocation.slice(1)).toEqual([91, 0]);
    const root = actorRoot(shotActorObject)!, worldLocation = sourcePositionToWorld({ x: shot.spawnLocation[0], y: 91, z: 0 } satisfies SourcePosition);
    expect(actorLocationFrameOf(root).position.subtract(new Vector3(worldLocation.x, worldLocation.y, worldLocation.z)).length()).toBeLessThan(1e-9);
    expect(root.computeWorldMatrix(true).isIdentity()).toBe(true);
    const shotRenders = renderedStubPresentations.filter(render => render.componentObject.startsWith(`${shotActorObject}.`));
    expect(new Set(shotRenders.map(render => render.componentObject))).toEqual(new Set(["SpriteEmitter9", "MeshEmitter15", "MeshEmitter16"].map(symbol => `${shotActorObject}.${symbol}`)));
    expect(shotRenders.map(render => render.presentation.actorRotation)).toEqual(shotRenders.map(() => shot.spawnRotation));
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
    const unpublished = presentedPowerStrike(servedPowerStrikeManifest);
    await unpublished.presentation.present(powerStrikeCast);
    unpublished.stage(initTransition);
    expect(unpublished.lastCast().effectActorReferences).toEqual([]);
    expect(unpublished.actorOf(initActorObject).gaps).toContain("skill-effect-effect-actor-enrollment-words-unpublished:init");
  });

  it("names Actor.bAnimByOwner, the RW-7 q7 meaning of +0x2e4 & 0x8000, on every effect cast, since no effect actor class is known to set it", async () => {
    const cast = presentedPowerStrike();
    await cast.presentation.present(powerStrikeCast);
    expect(cast.lastCast().gaps).toContain(skillEffectActorAnimByOwnerUnportedGap);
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
    const twoInitActors = structuredClone(enrolledPowerStrikeManifest);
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
    stubbedPowerStrikeBundles.failingActor = initActorObject;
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

  it(`destroys a superseded cast's referenced actors at its native action stop before Finalize, and none after Finalize released them (${supersedingCastRw12Answer}, cases a and b)`, async () => {
    const nativeActionStop = { kind: "ended", atSeconds: .2, reason: "native-action-stop", effectEntries: "destroyed-by-magic-stop" } as const;
    const beforeFinalize = presentedPowerStrike();
    await beforeFinalize.presentation.present(powerStrikeCast);
    beforeFinalize.stage(initTransition);
    await flushLoads();
    await beforeFinalize.presentation.present({ ...powerStrikeCast });
    expect(beforeFinalize.presentation.effectsInspection().liveActors).toBe(1);
    beforeFinalize.stage(nativeActionStop, powerStrikeCast);
    beforeFinalize.presentation.advance(1 / 60);
    expect(beforeFinalize.presentation.effectsInspection().liveActors).toBe(0);
    const afterFinalize = presentedPowerStrike(withInitPlacement(placement => { placement.cleanupOnFinalize = finalizeDropsReferenceCleanup; }));
    await afterFinalize.presentation.present(powerStrikeCast);
    afterFinalize.stage(initTransition);
    afterFinalize.stage(shotTransition);
    await flushLoads();
    await afterFinalize.presentation.present({ ...powerStrikeCast });
    afterFinalize.stage(nativeActionStop, powerStrikeCast);
    afterFinalize.presentation.advance(1 / 60);
    expect(afterFinalize.presentation.effectsInspection().liveActors).toBe(2);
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

  it("keeps a superseded cast's dispatch until its native action stop destroys what it spawned, and spawns nothing for an untargeted cast whose stages never start", async () => {
    const { presentation, stage } = presentedPowerStrike();
    await presentation.present(powerStrikeCast);
    stage(initTransition, powerStrikeCast);
    const newer = { ...powerStrikeCast };
    await presentation.present(newer);
    await flushLoads();
    expect(presentation.effectsInspection()).toMatchObject({ liveActors: 1, supersededCastsAwaitingTheirEnd: 1 });
    stage({ kind: "ended", atSeconds: .5, reason: "native-action-stop", effectEntries: "destroyed-by-magic-stop" }, powerStrikeCast);
    presentation.advance(1 / 60);
    expect(presentation.effectsInspection()).toMatchObject({ liveActors: 0, supersededCastsAwaitingTheirEnd: 0 });
    await presentation.present(untargetedPowerStrikeCast);
    presentation.observeStage({ event: untargetedPowerStrikeCast, stagesUnavailable: "skill-cast-init-refused:untargeted" });
    await flushLoads();
    expect(presentation.effectsInspection()).toMatchObject({ casts: 3, liveActors: 0, lastCast: { cast: 3, actors: [] } });
  });

  it("releases a superseded cast whose stages never started at once, so no later stage can reach it, instead of holding it until an end that never comes", async () => {
    const { presentation, stage } = presentedPowerStrike();
    await presentation.present(powerStrikeCast);
    await presentation.present({ ...powerStrikeCast });
    stage(initTransition, powerStrikeCast);
    await flushLoads();
    presentation.advance(1 / 60);
    expect(presentation.effectsInspection()).toMatchObject({ casts: 2, liveActors: 0, supersededCastsAwaitingTheirEnd: 0 });
  });

  it("leaves the running cast's presentation and effects alone for a packet that runs no NActionStop, and starts no dispatch for it (RW12-1)", async () => {
    const { presentation, stage, packetsKeepingTheRunningCast } = presentedPowerStrike();
    await presentation.present(powerStrikeCast);
    stage(initTransition, powerStrikeCast);
    await flushLoads();
    const typeZeroPacket = { ...powerStrikeCast };
    packetsKeepingTheRunningCast.add(typeZeroPacket);
    expect(await presentation.present(typeZeroPacket)).toMatchObject({ reason: skillCastPacketKeepsRunningCastReason, emitterActors: 0 });
    expect(presentation.effectsInspection()).toMatchObject({ casts: 1, liveActors: 1 });
    stage({ kind: "ended", atSeconds: .5, reason: "native-action-stop", effectEntries: "destroyed-by-magic-stop" }, powerStrikeCast);
    presentation.advance(1 / 60);
    expect(presentation.effectsInspection().liveActors).toBe(0);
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

  it("spawns s_u002_a and p_u004_a of a warm second cast with prepared playbacks that draw particles on their stage frames, the init actor placed on the caster drawn the frame before its first update", async () => {
    const { presentation, hand, stage, advanceFrames, actorRoot, actorOf } = presentedPowerStrike();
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
    hand.position.set(1.5, 2, -1);
    advanceFrames(1);
    expect(actorOf(initActorObject).particles.peakLiveParticles).toBeGreaterThan(0);
    expect(actorOf(initActorObject)).toMatchObject({ location: handWorldPosition(hand).asArray(), attachBone: { lost: false, ownerUndrawnUpdates: 0 } });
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
});
