import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import type { SkillCastStageTransition } from "../../src/animation/skillCastStageRunner";
import type { NativeCatalogIndex } from "../../src/assets/native/nativeCatalogIndex";
import type { NativePawnSkeletalOwner } from "../../src/assets/native/nativePawnSkeletalOwner";
import { buildCastSkillIndex } from "../../src/effects/castSkillIndex";
import { locateEffectCastingLifeRule, locateEffectCastingLifeSeconds } from "../../src/effects/locateEffectSpawns";
import type { LoadedEffectComponent } from "../../src/effects/loadEffectComponent";
import { parseEffectManifest, type EffectBundle, type EffectComponent, type EffectManifest } from "../../src/effects/nativeEffectComponents";
import { createSkillCastPresentation, type SkillCastEvent } from "../../src/effects/skillCastPresentation";
import { verifiedLocateEffectMeshOriginZ } from "../../src/effects/skillEffectActorPoses";

import type { MovementSourceCylinder } from "../../src/runtime/worldMovementWiring";
import { servedIceBoltMagicType } from "./support/servedIceBoltClipsFixture";
import { locateEffectCastingEffectScaleUnresolvedGap, locateEffectOriginZUnresolvedGap, locateEffectOwnerDrawScaleUnresolvedGap, locateEffectPawnPitchRollUnheldGap, locateEffectProjectileBranchUnportedGap, locateEffectShotPendingGateUnverifiedGap, locateEffectSizeScaleRadiusUnresolvedGap, locateEffectTargetPositionUnreadGap, locateEffectTrailFollowUnportedGap, skillEffectShotAssociatedTargetsUnportedGap } from "../../src/effects/locateEffectGapNames";

const servedIceBoltManifestSha256 = "e6ccf433fb6234b13ba3f365ed6425da8f8bfd5bc812aea7a3ceba4ee98a78cc";
const servedIceBoltManifest = parseEffectManifest(JSON.parse(readFileSync(`public/l2/effects/${servedIceBoltManifestSha256}/manifest.json`, "utf8")));
const castingActorObject = "lineageeffect.el_ice_bolt_ca", shotActorObject = "lineageeffect.el_ice_bolt_ta";
const verifiedIceBoltShotTimeSeconds = Math.fround(2.84660983);
const unresolvedImageRouteReason = "effect-primitive-texture-unresolved:unproved-or-different-image-route";
const verifiedFixtureDrawScale = 1;
const verifiedMagicCaster: NativePawnSkeletalOwner = { meshIdentity: "Magic.MMagic_m000_f", drawScale: verifiedFixtureDrawScale };
const fighterCaster: NativePawnSkeletalOwner = { meshIdentity: "Fighter.MFighter_m000_f", drawScale: verifiedFixtureDrawScale };
const reaFacingAwayCasterYawUnits = 49152;
const casterYawAfterTurnUnits = 16383;
const reaFacingAwaySpawnRotation = { pitch: 0, yaw: 16383, roll: 0 };
const reaCasterLocation = { x: 100, y: 200, z: 300 }, reaTargetLocation = { x: 100, y: 240, z: 300 };
const bundles = vi.hoisted(() => ({ manifest: null as EffectManifest | null }));

vi.mock("../../src/effects/nativeEffectComponents", async importOriginal => {
  const original = await importOriginal<typeof import("../../src/effects/nativeEffectComponents")>();
  return { ...original, loadCastSkillEffectBundle: async (): Promise<EffectBundle> => ({ manifest: bundles.manifest!, manifestSha256: servedIceBoltManifestSha256,
    readResource: async () => { throw new Error("the stub components read no resources"); } }) };
});

vi.mock("../../src/effects/loadEffectComponent", () => ({
  loadEffectComponent: async (scene: Scene, _bundle: EffectBundle, component: EffectComponent): Promise<LoadedEffectComponent> => {
    const root = new TransformNode(`stub component ${component.object}`, scene);
    return { root, meshes: [], frames: [], component, record: {} as LoadedEffectComponent["record"], materials: [],
      render: () => 0, compileMaterials: async () => undefined, inspection: () => ({}), dispose: () => root.dispose() };
  },
}));

const releases: (() => void)[] = [];
afterEach(() => { releases.splice(0).reverse().forEach(release => release()); bundles.manifest = null; });

const iceBoltCast: SkillCastEvent = { type: "skill-cast", casterId: "local-player", skillId: 1184, level: 1, hitTimeMilliseconds: 3100, targetId: "native-musveren" };
const selfTargetedIceBoltCast: SkillCastEvent = { ...iceBoltCast, targetId: "local-player" };
const initTransition: SkillCastStageTransition = { kind: "init", atSeconds: 0, shotTimeSeconds: verifiedIceBoltShotTimeSeconds, magicType: servedIceBoltMagicType };

function shotTransition(pending: 1 | 2): SkillCastStageTransition {
  return { kind: "shot", atSeconds: verifiedIceBoltShotTimeSeconds, clipSeconds: .5, notifyClipSeconds: .5, pending };
}

const catalogIndex: NativeCatalogIndex = {
  lookup: key => key === "skill:1184:1" ? { status: "converted", key, namedGaps: [], record: { skillId: 1184, level: 1,
    effectComponentId: "interlude:skill:1184:level:1:skill-root" } } : { status: "not-in-catalog", key, reason: "not in catalog" },
  keys: () => ["skill:1184:1"],
};

function presentedIceBolt(casterSkeletalOwner: NativePawnSkeletalOwner) {
  bundles.manifest = structuredClone(servedIceBoltManifest);
  const engine = new NullEngine(), scene = new Scene(engine);
  releases.push(() => { scene.dispose(); engine.dispose(); });
  const cylinders = new Map<string, MovementSourceCylinder>([
    ["local-player", { location: reaCasterLocation, collisionRadiusUnits: 9, yawUnits: reaFacingAwayCasterYawUnits }],
    ["native-musveren", { location: reaTargetLocation, collisionRadiusUnits: 18, yawUnits: 0 }],
  ]);
  const presentation = createSkillCastPresentation({ scene, catalogIndex, signal: new AbortController().signal, packetKeepsRunningCast: () => false,
    castSkillIndex: buildCastSkillIndex([{ id: "interlude:skill:1184:level:1:skill-root", manifestSha256: servedIceBoltManifestSha256,
      manifest: `/l2/effects/${servedIceBoltManifestSha256}/manifest.json` }]),
    dispatch: { pawnCylinder: entityId => cylinders.get(entityId) ?? null, rightHandBone: () => null,
      pawnSkeletalOwner: entityId => entityId === "local-player" ? casterSkeletalOwner : { meshIdentity: null, drawScale: null } } });
  releases.push(() => presentation.dispose());
  const stage = (transition: SkillCastStageTransition, event: SkillCastEvent = iceBoltCast) => presentation.observeStage({ event, transition });
  const lastCast = () => presentation.effectsInspection().lastCast!;
  const actorOf = (actorObject: string) => lastCast().actors.find(actor => actor.actorObject === actorObject);
  return { presentation, stage, lastCast, actorOf, cylinders };
}

function flushLoads(): Promise<void> {
  return new Promise(resolve => { setTimeout(resolve, 0); });
}

describe("Ice Bolt 1184:1 LocateEffect stages", () => {
  it("parses the served skill root with its unresolved IceTexture primitives and presents both actors with the textures listed as not drawn", async () => {
    const { presentation } = presentedIceBolt(fighterCaster);
    const inspection = await presentation.present(iceBoltCast);
    expect(inspection).toMatchObject({ key: "skill:1184:1", reason: null, emitterActors: 2, placements: [
      { actorObject: castingActorObject, source: "locate-effect", side: "caster", sourceStage: "CastingActions", unappliedFields: ["AttachOn", "bSizeScale"] },
      { actorObject: shotActorObject, source: "locate-effect", side: "target", sourceStage: "ShotActions", unappliedFields: ["AttachOn", "bOnMultiTarget"] },
    ] });
    expect(inspection.notDrawn).toEqual([
      { object: `${shotActorObject}.MeshEmitter3`, reason: unresolvedImageRouteReason },
      { object: `${shotActorObject}.MeshEmitter6`, reason: unresolvedImageRouteReason },
    ]);
  });

  it("spawns el_ice_bolt_ca on the facing-away caster at the init stage on the REA caster-to-target bearing with particle life ShotTime + 0.2, el_ice_bolt_ta waits for the shot", async () => {
    const { presentation, stage, lastCast, actorOf } = presentedIceBolt(fighterCaster);
    await presentation.present(iceBoltCast);
    stage(initTransition);
    await flushLoads();
    const casting = actorOf(castingActorObject)!;
    expect(casting).toMatchObject({ stage: "init", status: "playing", spawnLocation: [100, 200, 300], spawnRotation: reaFacingAwaySpawnRotation,
      attachBone: null, lifeSpan: null, failure: null,
      adjustLife: { status: "adjusted", lifeSeconds: Math.fround(verifiedIceBoltShotTimeSeconds + locateEffectCastingLifeRule.shotTimeOffsetSeconds) } });
    expect(casting.gaps).toEqual(expect.arrayContaining([locateEffectTrailFollowUnportedGap, locateEffectCastingEffectScaleUnresolvedGap,
      locateEffectSizeScaleRadiusUnresolvedGap, locateEffectOriginZUnresolvedGap(fighterCaster.meshIdentity)]));
    expect(actorOf(shotActorObject)).toBeUndefined();
    expect(lastCast().effectActorReferences).toEqual([castingActorObject]);
  });

  it("never offers the live LocateEffect el_ice_bolt_ca as the init actor a stage 1 sound follows, since SkillEffectInit 0x104fa6ad passes only the dispatch actor", async () => {
    const { presentation, stage, actorOf } = presentedIceBolt(fighterCaster);
    await presentation.present(iceBoltCast);
    stage(initTransition);
    await flushLoads();
    expect(actorOf(castingActorObject)).toMatchObject({ stage: "init", status: "playing" });
    expect(presentation.initEffectActorFollower(iceBoltCast)()).toEqual({ status: "spawn-failed", reason: "skill-effect-init-actor-not-placed" });
  });

  it("spawns el_ice_bolt_ta on the event target at zero offset at the shot, enrolls both and drops the references at the pending 2 Finalize", async () => {
    const pendingOne = presentedIceBolt(fighterCaster);
    await pendingOne.presentation.present(iceBoltCast);
    pendingOne.stage(initTransition);
    pendingOne.stage(shotTransition(1));
    expect(pendingOne.lastCast().effectActorReferences).toEqual([castingActorObject, shotActorObject]);
    const shot = pendingOne.actorOf(shotActorObject)!;
    expect(shot).toMatchObject({ stage: "shot", spawnLocation: [100, 240, 300], spawnRotation: reaFacingAwaySpawnRotation, adjustLife: { status: "not-applicable" } });
    expect(shot.gaps).toEqual(expect.arrayContaining([locateEffectTrailFollowUnportedGap, locateEffectShotPendingGateUnverifiedGap,
      skillEffectShotAssociatedTargetsUnportedGap]));
    expect(shot.gaps).not.toContain(locateEffectCastingEffectScaleUnresolvedGap);
    const pendingTwo = presentedIceBolt(fighterCaster);
    await pendingTwo.presentation.present(iceBoltCast);
    pendingTwo.stage(initTransition);
    pendingTwo.stage(shotTransition(2));
    expect(pendingTwo.lastCast().actors.map(actor => actor.actorObject)).toEqual([castingActorObject, shotActorObject]);
    expect(pendingTwo.lastCast().effectActorReferences).toEqual([]);
  });

  it("drops el_ice_bolt_ca 25.3 units below the caster on the verified MMagic_m000_f fixture and names no Origin.Z gap", async () => {
    const { presentation, stage, actorOf } = presentedIceBolt(verifiedMagicCaster);
    await presentation.present(iceBoltCast);
    stage(initTransition);
    const casting = actorOf(castingActorObject)!;
    expect(casting.spawnLocation).toEqual([100, 200, Math.fround(300 - verifiedLocateEffectMeshOriginZ[0]!.originZ)]);
    expect(casting.gaps).not.toContain(locateEffectOriginZUnresolvedGap(verifiedMagicCaster.meshIdentity));
    expect(casting.gaps).not.toContain(locateEffectOwnerDrawScaleUnresolvedGap);
  });

  it("lists no projectile branch or pawn pitch and roll gap on either actor of the targeted cast", async () => {
    const { presentation, stage, lastCast } = presentedIceBolt(fighterCaster);
    await presentation.present(iceBoltCast);
    stage(initTransition);
    stage(shotTransition(1));
    const gaps = lastCast().actors.flatMap(actor => actor.gaps);
    expect(lastCast().actors).toHaveLength(2);
    expect(gaps).not.toContain(locateEffectProjectileBranchUnportedGap);
    expect(gaps).not.toContain(locateEffectPawnPitchRollUnheldGap);
  });

  it("turns a self-targeted cast by the caster yaw sampled at the init stage before the cast turn, even when the placements arrive after the turn", async () => {
    const { presentation, stage, actorOf, cylinders } = presentedIceBolt(fighterCaster);
    const presenting = presentation.present(selfTargetedIceBoltCast);
    stage(initTransition, selfTargetedIceBoltCast);
    cylinders.set("local-player", { ...cylinders.get("local-player")!, yawUnits: casterYawAfterTurnUnits });
    await presenting;
    stage(shotTransition(1), selfTargetedIceBoltCast);
    expect(actorOf(castingActorObject)).toMatchObject({ spawnLocation: [100, 200, 300], spawnRotation: { pitch: 0, yaw: reaFacingAwayCasterYawUnits, roll: 0 } });
    expect(actorOf(castingActorObject)!.gaps).toContain(locateEffectPawnPitchRollUnheldGap);
    expect(actorOf(shotActorObject)).toMatchObject({ spawnLocation: [100, 200, 300], spawnRotation: { pitch: 0, yaw: casterYawAfterTurnUnits, roll: 0 } });
  });

  it("lists el_ice_bolt_ca unplaced as locate-effect-target-position-unread and spawns nothing when the named target has no position at the init stage", async () => {
    const { presentation, stage, lastCast, actorOf, cylinders } = presentedIceBolt(fighterCaster);
    await presentation.present(iceBoltCast);
    cylinders.delete(iceBoltCast.targetId!);
    stage(initTransition);
    expect(actorOf(castingActorObject)).toBeUndefined();
    expect(lastCast().effectActorReferences).toEqual([]);
    expect(lastCast().unplaced).toEqual([{ actorObject: castingActorObject, stage: "init", reason: locateEffectTargetPositionUnreadGap }]);
  });

  it("takes casting life from the event skill ShotTime, shortens it for cast style 13 and applies none without a positive ShotTime", () => {
    expect(locateEffectCastingLifeSeconds(verifiedIceBoltShotTimeSeconds, servedIceBoltMagicType)).toBe(Math.fround(verifiedIceBoltShotTimeSeconds + 0.2));
    expect(locateEffectCastingLifeSeconds(verifiedIceBoltShotTimeSeconds, 13)).toBe(Math.fround(verifiedIceBoltShotTimeSeconds - 0.46666667));
    expect(locateEffectCastingLifeSeconds(0, servedIceBoltMagicType)).toBeNull();
  });
});
