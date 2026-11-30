import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseEffectManifest, type EffectManifest } from "../../src/effects/nativeEffectComponents";
import { evaluateSkillAdjustLifeGate } from "../../src/effects/skillDispatchEffectActor";
import { skillDispatchActorPlacements, type SkillAdjustLifeGate } from "../../src/effects/skillDispatchPlacements";

const servedPowerStrikeManifestSha256 = "909dd1150cd5caa109723f86f9f7ebe054d5b55795f6b22b27a47dbb02cfc6dd";
const servedPowerStrikeManifest = parseEffectManifest(JSON.parse(readFileSync(`public/l2/effects/${servedPowerStrikeManifestSha256}/manifest.json`, "utf8")));
const pc2AdjustLifeGate: SkillAdjustLifeGate = { emitterNonNull: true, actorIsPawn: true, spawnSecondActorArgumentNonNull: true, casterMagicAniStatus: 0 };

type PlacementBlocks = Record<"init" | "shot", { placement: Record<string, unknown> }>;

function editedPlacements(edit: (blocks: PlacementBlocks) => void): EffectManifest {
  const manifest = structuredClone(servedPowerStrikeManifest);
  edit((manifest.sourceDispatch as { reviewedObservations: PlacementBlocks }).reviewedObservations);
  return manifest;
}

describe("skill dispatch placements", () => {
  it("places s_u002_a at init on the caster RightHandBone fixture and p_u004_a at the pending 2 shot from the served manifest", () => {
    const [shot, init] = skillDispatchActorPlacements(servedPowerStrikeManifest);
    expect(init).toMatchObject({ status: "placed", actorObject: "lineageeffect.s_u002_a", placement: { stage: "init",
      attachFixture: { mesh: "MFighter_m000_f", boneName: "Weapon_R_Bone", boneIndex: 33, noneFallbackBoneName: "bip01_spine" },
      attachNoneNameFallbackBoneIndex: 2, lifeSpanDestroyThresholdSeconds: 9.999999747378752e-05, particleLifetimeOffsetSeconds: 1,
      sizeScaleArg4: null } });
    expect(shot).toMatchObject({ status: "placed", actorObject: "lineageeffect.p_u004_a",
      placement: { stage: "shot", requiresPendingNotify: 2, branches: ["primary-target", "associated-targets"] } });
  });

  it("reads the adjust-life gate and normal cast end cleanup when the manifest publishes them and keeps null as null", () => {
    const [, servedInit] = skillDispatchActorPlacements(servedPowerStrikeManifest);
    const servedPlacement = servedInit?.status === "placed" && servedInit.placement.stage === "init" ? servedInit.placement : null;
    expect(servedPlacement).toMatchObject({ adjustLifeGate: null, normalCastEndCleanup: null });
    const published = editedPlacements(blocks => {
      blocks.init.placement.adjustLifeGate = { ...pc2AdjustLifeGate, lifetimeFixture: { shotTimeSeconds: 1.0800000429153442, particleLifetimeSeconds: 2.0799999237060547 } };
      blocks.init.placement.normalCastEndCleanup = "clear-references-without-destroy-emitters-end-by-lifespan-or-auto-destroy";
      blocks.init.placement.cleanupOnFinalize = "drop-reference-init-ends-by-own-lifespan";
    });
    const [, init] = skillDispatchActorPlacements(published);
    expect(init).toMatchObject({ status: "placed", placement: { adjustLifeGate: pc2AdjustLifeGate,
      normalCastEndCleanup: "clear-references-without-destroy-emitters-end-by-lifespan-or-auto-destroy", cleanupOnFinalize: "drop-reference-init-ends-by-own-lifespan" } });
  });

  it("enrolls in the caster EffectActor only when word13 is 0 and word14 is not, and keeps unpublished words as null without unplacing the actor", () => {
    const enrollmentOf = (manifest: EffectManifest) => skillDispatchActorPlacements(manifest).map(placed => placed.status === "placed" ? placed.placement.effectActorEnrollment : "unplaced");
    expect(enrollmentOf(servedPowerStrikeManifest)).toEqual([null, null]);
    const withInitWords = (words: unknown) => editedPlacements(blocks => { blocks.init.placement.effectActorEnrollmentWords = words; });
    expect(enrollmentOf(withInitWords({ word13: 0, word14: 1 }))).toEqual([null, true]);
    expect(enrollmentOf(withInitWords({ word13: 1, word14: 1 }))).toEqual([null, false]);
    expect(enrollmentOf(withInitWords({ word13: 0, word14: 0 }))).toEqual([null, false]);
    expect(() => skillDispatchActorPlacements(withInitWords("0,1"))).toThrow("effectActorEnrollmentWords is malformed");
    expect(() => skillDispatchActorPlacements(withInitWords({ word13: 0 }))).toThrow("word14 is malformed");
    expect(() => skillDispatchActorPlacements(withInitWords({ word13: 1 }))).toThrow("word14 is malformed");
    expect(() => skillDispatchActorPlacements(withInitWords({ word13: 1, word14: "x" }))).toThrow("word14 is malformed");
  });

  it("keeps an actor unplaced with a named reason when its stage block is absent or names a rule the runtime does not implement", () => {
    const withoutShot = editedPlacements(blocks => { delete (blocks as Partial<PlacementBlocks>).shot; });
    expect(skillDispatchActorPlacements(withoutShot)[0]).toEqual({ status: "unplaced", actorObject: "lineageeffect.p_u004_a", stage: "shot",
      reason: "skill-effect-dispatch-placement-unpublished:shot" });
    const offsetAttachment = editedPlacements(blocks => { blocks.init.placement.relativeLocation = [0, 0, 5]; });
    expect(skillDispatchActorPlacements(offsetAttachment)[1]).toMatchObject({ status: "unplaced", reason: "skill-effect-dispatch-rule-unsupported:init.relativeLocation" });
    const unknownStage = structuredClone(servedPowerStrikeManifest);
    unknownStage.actors[0]!.dispatchStages = ["finalize"];
    expect(skillDispatchActorPlacements(unknownStage)[0]).toMatchObject({ status: "unplaced", reason: "skill-effect-dispatch-stage-unported:finalize" });
  });

  it("refuses a malformed placement value at the manifest boundary", () => {
    const malformed = editedPlacements(blocks => { blocks.init.placement.lifeSpanDestroyThreshold = "0.0001"; });
    expect(() => skillDispatchActorPlacements(malformed)).toThrow("lifeSpanDestroyThreshold is malformed");
  });
});

describe("skill adjust-life gate", () => {
  const traced = { emitterNonNull: true, actorIsPawn: true, spawnSecondActorArgumentNonNull: true, casterMagicAniStatus: 0 };

  it("adjusts only when all four pc2 conditions hold", () => {
    expect(evaluateSkillAdjustLifeGate(pc2AdjustLifeGate, traced)).toBe("adjust");
    expect(evaluateSkillAdjustLifeGate(pc2AdjustLifeGate, { ...traced, casterMagicAniStatus: 1 })).toEqual({ status: "skipped", failedCondition: "casterMagicAniStatus" });
    expect(evaluateSkillAdjustLifeGate(pc2AdjustLifeGate, { ...traced, spawnSecondActorArgumentNonNull: false }))
      .toEqual({ status: "skipped", failedCondition: "spawnSecondActorArgumentNonNull" });
  });

  it("names an untraced input instead of adjusting and names an unpublished gate", () => {
    expect(evaluateSkillAdjustLifeGate(pc2AdjustLifeGate, { ...traced, spawnSecondActorArgumentNonNull: null, casterMagicAniStatus: null })).toEqual({
      status: "unresolved", reasons: ["skill-effect-adjust-life-input-untraced:spawnSecondActorArgumentNonNull",
        "skill-effect-adjust-life-input-untraced:casterMagicAniStatus"] });
    expect(evaluateSkillAdjustLifeGate(null, traced)).toEqual({ status: "gate-unpublished", reason: "skill-effect-adjust-life-gate-unpublished" });
  });
});
