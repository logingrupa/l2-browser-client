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
import type { MovementSourceCylinder } from "../../src/runtime/worldMovementWiring";
import { servedIceBoltMagicType } from "./support/servedIceBoltClipsFixture";

const servedIceBoltManifestSha256 = "e6ccf433fb6234b13ba3f365ed6425da8f8bfd5bc812aea7a3ceba4ee98a78cc";
const servedIceBoltManifest = parseEffectManifest(JSON.parse(readFileSync(`public/l2/effects/${servedIceBoltManifestSha256}/manifest.json`, "utf8")));
const castingActorObject = "lineageeffect.el_ice_bolt_ca", shotActorObject = "lineageeffect.el_ice_bolt_ta";
const verifiedIceBoltShotTimeSeconds = Math.fround(2.84660983);
const unresolvedImageRouteReason = "effect-primitive-texture-unresolved:unproved-or-different-image-route";
const verifiedFixtureDrawScale = 1;
const verifiedMagicCaster: NativePawnSkeletalOwner = { meshIdentity: "Magic.MMagic_m000_f", drawScale: verifiedFixtureDrawScale };
const fighterCaster: NativePawnSkeletalOwner = { meshIdentity: "Fighter.MFighter_m000_f", drawScale: verifiedFixtureDrawScale };
const casterYawBeforeTurnUnits = 16384;
const casterTurnEndYawTowardMusverenUnits = 0;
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
    ["local-player", { location: { x: 100, y: 200, z: 300 }, collisionRadiusUnits: 9, yawUnits: casterYawBeforeTurnUnits }],
    ["native-musveren", { location: { x: 400, y: 200, z: 310 }, collisionRadiusUnits: 18, yawUnits: 0 }],
  ]);
  const presentation = createSkillCastPresentation({ scene, catalogIndex, signal: new AbortController().signal,
    castSkillIndex: buildCastSkillIndex([{ id: "interlude:skill:1184:level:1:skill-root", manifestSha256: servedIceBoltManifestSha256,
      manifest: `/l2/effects/${servedIceBoltManifestSha256}/manifest.json` }]),
    dispatch: { pawnCylinder: entityId => cylinders.get(entityId) ?? null, rightHandBone: () => null,
      pawnSkeletalOwner: entityId => entityId === "local-player" ? casterSkeletalOwner : { meshIdentity: null, drawScale: null } } });
  releases.push(() => presentation.dispose());
  const stage = (transition: SkillCastStageTransition) => presentation.observeStage({ event: iceBoltCast, transition });
  const lastCast = () => presentation.effectsInspection().lastCast!;
  const actorOf = (actorObject: string) => lastCast().actors.find(actor => actor.actorObject === actorObject);
  return { presentation, stage, lastCast, actorOf };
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

  it("spawns el_ice_bolt_ca on the caster from the init stage turned to the cast turn end yaw with particle life ShotTime + 0.2 and leaves el_ice_bolt_ta for the shot", async () => {
    const { presentation, stage, lastCast, actorOf } = presentedIceBolt(fighterCaster);
    await presentation.present(iceBoltCast);
    stage(initTransition);
    await flushLoads();
    const casting = actorOf(castingActorObject)!;
    expect(casting).toMatchObject({ stage: "init", status: "playing", spawnLocation: [100, 200, 300],
      spawnRotation: { pitch: 0, yaw: casterTurnEndYawTowardMusverenUnits, roll: 0 },
      attachBone: null, lifeSpan: null, failure: null,
      adjustLife: { status: "adjusted", lifeSeconds: Math.fround(verifiedIceBoltShotTimeSeconds + locateEffectCastingLifeRule.shotTimeOffsetSeconds) } });
    expect(casting.gaps).toEqual(expect.arrayContaining(["locate-effect-trail-follow-unported", "locate-effect-aim-or-caster-rotation-unresolved",
      "locate-effect-projectile-branch-unported", "locate-effect-casting-effect-scale-unresolved", "locate-effect-size-scale-radius-unresolved",
      `locate-effect-origin-z-unresolved:${fighterCaster.meshIdentity}`]));
    expect(actorOf(shotActorObject)).toBeUndefined();
    expect(lastCast().effectActorReferences).toEqual([castingActorObject]);
  });

  it("spawns el_ice_bolt_ta on the event target at zero offset at the shot, enrolls both and drops the references at the pending 2 Finalize", async () => {
    const pendingOne = presentedIceBolt(fighterCaster);
    await pendingOne.presentation.present(iceBoltCast);
    pendingOne.stage(initTransition);
    pendingOne.stage(shotTransition(1));
    expect(pendingOne.lastCast().effectActorReferences).toEqual([castingActorObject, shotActorObject]);
    const shot = pendingOne.actorOf(shotActorObject)!;
    expect(shot).toMatchObject({ stage: "shot", spawnLocation: [400, 200, 310], spawnRotation: { pitch: 0, yaw: casterTurnEndYawTowardMusverenUnits, roll: 0 },
      adjustLife: { status: "not-applicable" } });
    expect(shot.gaps).toEqual(expect.arrayContaining(["locate-effect-trail-follow-unported", "locate-effect-shot-pending-gate-unverified",
      "skill-effect-shot-associated-targets-unported"]));
    expect(shot.gaps).not.toContain("locate-effect-casting-effect-scale-unresolved");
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
    expect(casting.spawnLocation).toEqual([100, 200, Math.fround(300 - 25.299999237060547)]);
    expect(casting.gaps.some(gap => gap.startsWith("locate-effect-origin-z-unresolved") || gap === "locate-effect-owner-draw-scale-unresolved")).toBe(false);
  });

  it("takes casting life from the event skill ShotTime, shortens it for cast style 13 and applies none without a positive ShotTime", () => {
    expect(locateEffectCastingLifeSeconds(verifiedIceBoltShotTimeSeconds, servedIceBoltMagicType)).toBe(Math.fround(verifiedIceBoltShotTimeSeconds + 0.2));
    expect(locateEffectCastingLifeSeconds(verifiedIceBoltShotTimeSeconds, 13)).toBe(Math.fround(verifiedIceBoltShotTimeSeconds - 0.46666667));
    expect(locateEffectCastingLifeSeconds(0, servedIceBoltMagicType)).toBeNull();
  });
});
