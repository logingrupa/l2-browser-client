import { afterEach, describe, expect, it, vi } from "vitest";
import { skillEffectAttachPlacementPreviousFrameDrawGap, skillEffectAttachPlacementResumptionUntestedGap, skillEffectBoneAttachOpenGaps } from "../../src/effects/locateEffectGapNames";
import { actorLocationFrameOf, flushLoads, handWorldPosition, initActorObject, presentedPowerStrike, releasePresentedPowerStrikes } from "./support/powerStrikeDispatchPresentationHarness";
import { initTransition, powerStrikeCast } from "./support/skillSoundStagesHarness";

vi.mock("../../src/effects/nativeEffectComponents", async importOriginal => {
  const [original, stubs] = await Promise.all([importOriginal<typeof import("../../src/effects/nativeEffectComponents")>(),
    import("./support/powerStrikeDispatchEffectStubs")]);
  return { ...original, loadCastSkillEffectBundle: stubs.loadStubbedPowerStrikeEffectBundle };
});

vi.mock("../../src/effects/loadEffectComponent", async () => ({
  loadEffectComponent: (await import("./support/powerStrikeDispatchEffectStubs")).loadStubbedEffectComponent,
}));

afterEach(releasePresentedPowerStrikes);

describe("skill cast dispatch init actor on the caster Weapon_R_Bone (RW-22 q1 3c1a05e3 'Actor on a bone', FDynamicActor::Render 0x1065aaa0)", () => {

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
});
