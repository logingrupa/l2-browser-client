import { afterEach, describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import type { SkillCastStageTransition } from "../../src/animation/skillCastStageRunner";
import type { NativeCatalogIndex, NativeCatalogLookup } from "../../src/assets/native/nativeCatalogIndex";
import { buildCastSkillIndex } from "../../src/effects/castSkillIndex";
import type { LoadedEffectComponent } from "../../src/effects/loadEffectComponent";
import type { EffectBundle, EffectClassRecord, EffectComponent, EffectStageRecord } from "../../src/effects/nativeEffectComponents";

import { createSkillCastPresentation, type SkillCastEvent } from "../../src/effects/skillCastPresentation";
import type { MovementSourceCylinder } from "../../src/scene/world/movement/movementPresenter";
import { readSyntheticParticleFixture } from "./support/particleFixtures";
import { locateEffectCastingEffectScaleUnresolvedGap, locateEffectPawnPitchRollUnheldGap, skillEffectBoneAttachOpenGaps } from "../../src/effects/locateEffectGapNames";

const bundlesByManifestSha256 = vi.hoisted(() => new Map<string, EffectBundle>());
const resourceCachesPassedToBundleLoads = vi.hoisted(() => [] as unknown[]);

vi.mock("../../src/effects/nativeEffectComponents", async importOriginal => {
  const original = await importOriginal<typeof import("../../src/effects/nativeEffectComponents")>();
  return {
    ...original,
    loadCastSkillEffectBundle: async (record: { entry: Readonly<Record<string, unknown>> }, resources: unknown) => {
      resourceCachesPassedToBundleLoads.push(resources);
      const bundle = bundlesByManifestSha256.get(String(record.entry.manifestSha256));
      if (!bundle) throw new Error("the test serves no bundle for this record");
      return bundle;
    },
  };
});

vi.mock("../../src/effects/loadEffectComponent", () => ({
  loadEffectComponent: async (scene: Scene, _bundle: EffectBundle, component: EffectComponent): Promise<LoadedEffectComponent> => {
    const root = new TransformNode(`stub component ${component.object}`, scene);
    return {
      root, meshes: [], frames: [], component, record: {} as LoadedEffectComponent["record"], materials: [],
      render: () => 0, compileMaterials: async () => undefined, inspection: () => ({}), dispose: () => root.dispose(),
    };
  },
}));

const spriteFixture = readSyntheticParticleFixture("synthetic-sprite");
const actorObject = spriteFixture.actor.object;
const releases: (() => void)[] = [];
const casterCylinder: MovementSourceCylinder = { location: { x: 10, y: 20, z: 30 }, collisionRadiusUnits: 9, yawUnits: 0 };
const castSourcesWithoutTarget = { rightHandBone: () => null, pawnCylinder: (entityId: string) => entityId === "local-player" ? casterCylinder : null,
  pawnSkeletalOwner: () => ({ meshIdentity: null, drawScale: null, originZ: null }) };
const attachOnNone = 0, attachOnRightHand = 1, attachOnOutOfRange = 8;
const initTransition: SkillCastStageTransition = { kind: "init", atSeconds: 0, shotTimeSeconds: 1, magicType: 2 };
const shotTransition: SkillCastStageTransition = { kind: "shot", atSeconds: 1, clipSeconds: .5, notifyClipSeconds: .5, pending: 2 };
afterEach(() => { releases.splice(0).reverse().forEach(release => release()); bundlesByManifestSha256.clear(); });

function casterStage(effectObject: string, attachOn: number = attachOnNone): EffectStageRecord {
  return { class: "Engine.SkillAction_LocateEffect", stage: "CastingActions", effectObject: effectObject.toLowerCase(),
    effectiveProperties: { AttachOn: attachOn, EffectClass: { class: "Object", object: effectObject }, bRelativeToCylinder: true } };
}

function servedEmitterClassChainOf(emitterActorObject: string): EffectClassRecord[] {
  return [{ object: emitterActorObject, superClass: "Emitter" }, { object: "Engine.Emitter", superClass: "Actor" }, { object: "Engine.Actor", superClass: "Object" },
    { object: "Core.Object", superClass: null }];
}

function syntheticBundle(manifestSha256: string, stages: readonly EffectStageRecord[]): EffectBundle {
  return {
    manifestSha256,
    readResource: async () => { throw new Error("the stub components read no resources"); },
    manifest: {
      schemaVersion: 1, kind: "native-effect-components", resources: {}, textureGraph: [], stages: [...stages], classEnums: servedEmitterClassChainOf(actorObject),
      actors: [{ object: actorObject, properties: spriteFixture.actor.properties, effectiveProperties: spriteFixture.actor.effectiveProperties }],
      components: spriteFixture.components.map((component, emitterOrdinal) => ({
        object: component.object, class: component.class!, actor: actorObject, emitterOrdinal, sourcePointer: `/effects/0/children/${emitterOrdinal}`,
        properties: component.properties, effectiveProperties: component.effectiveProperties,
        bindings: { mesh: null, texture: null, primitiveMaterials: [] },
      })),
    },
  };
}

function effectComponentRecord(skillId: number, level: number, manifestSha256: string) {
  return { id: `interlude:skill:${skillId}:level:${level}:native-description-action`, manifestSha256, manifest: `/l2/effects/${manifestSha256}/manifest.json` };
}

function catalogIndexOf(lookups: readonly NativeCatalogLookup[]): NativeCatalogIndex {
  const byKey = new Map(lookups.map(lookup => [lookup.key, lookup]));
  return {
    lookup: key => byKey.get(key) ?? { status: "not-in-catalog", key, reason: "not in catalog" },
    keys: prefix => [...byKey.keys()].filter(key => key.startsWith(prefix)),
  };
}

function convertedSkill(skillId: number, level: number, namedGaps: readonly string[] = []): NativeCatalogLookup {
  return { status: "converted", key: `skill:${skillId}:${level}`, namedGaps,
    record: { skillId, level, effectComponentId: `interlude:skill:${skillId}:level:${level}:native-description-action` } };
}

function presentedSkill(skillId: number, level: number, stages: readonly EffectStageRecord[], namedGaps: readonly string[] = []) {
  const manifestSha256 = String(skillId % 10).repeat(64), engine = new NullEngine(), scene = new Scene(engine);
  releases.push(() => { scene.dispose(); engine.dispose(); });
  bundlesByManifestSha256.set(manifestSha256, syntheticBundle(manifestSha256, stages));
  const presentation = createSkillCastPresentation({ scene, catalogIndex: catalogIndexOf([convertedSkill(skillId, level, namedGaps)]),
    castSkillIndex: buildCastSkillIndex([effectComponentRecord(skillId, level, manifestSha256)]), dispatch: castSourcesWithoutTarget,
    signal: new AbortController().signal, packetKeepsRunningCast: () => false });
  releases.push(() => presentation.dispose());
  const lastCast = () => presentation.effectsInspection().lastCast!;
  const playbackRootsInScene = () => scene.transformNodes.filter(node => node.name === `Emitter actor playback: ${actorObject}` && !node.isDisposed());
  return { scene, presentation, lastCast, playbackRootsInScene };
}

function castOf(skillId: number, level: number, targetId?: string): SkillCastEvent {
  return { type: "skill-cast", casterId: "local-player", skillId, level, hitTimeMilliseconds: 1080, magicSkillUseFirstShortList: [], ...targetId === undefined ? {} : { targetId } };
}

function flushLoads(): Promise<void> {
  return new Promise(resolve => { setTimeout(resolve, 0); });
}

describe("skill cast presentation", () => {
  it("spawns a CastingActions LocateEffect actor on the caster at the init stage instead of at present", async () => {
    const { presentation, lastCast } = presentedSkill(7, 2, [casterStage(actorObject)]);
    const cast = castOf(7, 2);
    const inspection = await presentation.present(cast);
    expect(inspection).toMatchObject({ key: "skill:7:2", catalogStatus: "converted", reason: null, emitterActors: 1, notDrawn: [],
      placements: [{ actorObject, source: "locate-effect", side: "caster", sourceStage: "CastingActions", unappliedFields: [] }] });
    expect(lastCast().actors).toEqual([]);
    presentation.observeStage({ event: cast, transition: initTransition });
    await flushLoads();
    expect(lastCast().actors).toMatchObject([{ actorObject, stage: "init", status: "playing", spawnLocation: [10, 20, 30], attachBone: null }]);
    expect(lastCast().actors[0]!.gaps).toEqual(expect.arrayContaining([locateEffectPawnPitchRollUnheldGap, locateEffectCastingEffectScaleUnresolvedGap]));
    expect(lastCast().effectActorReferences).toEqual([actorObject]);
  });

  it("destroys the referenced EffectActor at a native action stop as MagicStop 0x10512384 does", async () => {
    const { presentation, lastCast } = presentedSkill(7, 2, [casterStage(actorObject)]);
    const cast = castOf(7, 2);
    await presentation.present(cast);
    presentation.observeStage({ event: cast, transition: initTransition });
    await flushLoads();
    const gapsBeforeStop = lastCast().gaps;
    expect(lastCast()).toMatchObject({ actors: [{ actorObject, status: "playing" }], effectActorReferences: [actorObject] });
    presentation.observeStage({ event: cast, transition: { kind: "ended", atSeconds: .5, reason: "native-action-stop", effectEntries: "destroyed-by-magic-stop" } });
    expect(lastCast()).toMatchObject({ status: "placed", actors: [{ actorObject, status: "destroyed", end: "magic-stop" }], effectActorReferences: [] });
    expect(lastCast().gaps).toEqual(gapsBeforeStop);
    presentation.advance(1 / 60);
    expect(presentation.effectsInspection().liveActors).toBe(0);
  });

  it("destroys the referenced EffectActor at a magic cancel through the +0x55c loop at 0x10512a17 (rea-deliveries/20261230-cast-stop-rw6 q5, cases.json Power Strike cancel at 700 ms destroyedInStop)", async () => {
    const { presentation, lastCast } = presentedSkill(7, 2, [casterStage(actorObject)]);
    const cast = castOf(7, 2);
    await presentation.present(cast);
    presentation.observeStage({ event: cast, transition: initTransition });
    await flushLoads();
    const gapsBeforeCancel = lastCast().gaps;
    presentation.observeStage({ event: cast, transition: { kind: "ended", atSeconds: .7, reason: "magic-cancel", effectEntries: "destroyed-by-magic-cancel" } });
    expect(lastCast()).toMatchObject({ status: "placed", actors: [{ actorObject, status: "destroyed", end: "magic-cancel" }], effectActorReferences: [] });
    expect(lastCast().gaps).toEqual(gapsBeforeCancel);
    expect(lastCast().gaps.some(gap => gap.startsWith("skill-effect-magic-cancel-unwired"))).toBe(false);
    presentation.advance(1 / 60);
    expect(presentation.effectsInspection().liveActors).toBe(0);
  });

  it("lists a bone-attached LocateEffect actor as not drawn under its unported attach method with the open attach rules named, and spawns nothing at the init stage", async () => {
    const { presentation, lastCast, playbackRootsInScene } = presentedSkill(17, 1, [casterStage(actorObject, attachOnRightHand)]);
    const cast = castOf(17, 1, "npc-1");
    expect(await presentation.present(cast)).toMatchObject({ emitterActors: 0, placements: [], featureGaps: [],
      notDrawn: [{ object: actorObject, reason: "locate-effect-attach-unported:right-hand" }], namedGaps: [...skillEffectBoneAttachOpenGaps] });
    presentation.observeStage({ event: cast, transition: initTransition });
    await flushLoads();
    expect(lastCast()).toMatchObject({ actors: [], unplaced: [], effectActorReferences: [] });
    expect(playbackRootsInScene()).toEqual([]);
  });

  it("records a LocateEffect decode refusal of a preloaded bundle as a preload failure and fails the cast of that bundle", async () => {
    const { presentation, lastCast } = presentedSkill(16, 1, [casterStage(actorObject, attachOnOutOfRange)]);
    const malformedAttachOn = /LocateEffect placement: .* CastingActions AttachOn is malformed in the effect manifest\./;
    presentation.prepare(16, 1);
    await flushLoads();
    expect(presentation.effectsInspection().bundlePreloadFailures).toEqual([{ key: "skill:16:1", failure: expect.stringMatching(malformedAttachOn) }]);
    await expect(presentation.present(castOf(16, 1))).rejects.toThrow(malformedAttachOn);
    expect(lastCast()).toMatchObject({ status: "released", actors: [] });
  });

  it("reads every cast's bundle through the one verified resource cache the presentation owns", async () => {
    const first = presentedSkill(7, 2, [casterStage(actorObject)]), other = presentedSkill(7, 2, [casterStage(actorObject)]);
    resourceCachesPassedToBundleLoads.length = 0;
    await first.presentation.present(castOf(7, 2));
    await first.presentation.present({ ...castOf(7, 2), casterId: "npc-1" });
    await other.presentation.present(castOf(7, 2));
    const [firstCache, secondCache, otherCache] = resourceCachesPassedToBundleLoads;
    expect(firstCache).toBeDefined();
    expect(secondCache).toBe(firstCache);
    expect(otherCache).not.toBe(firstCache);
  });

  it("answers a key absent from the catalog index with its catalog reason and starts nothing", async () => {
    const { presentation, playbackRootsInScene } = presentedSkill(8, 2, []);
    const inspection = await presentation.present(castOf(8, 1));
    expect(inspection).toMatchObject({ key: "skill:8:1", catalogStatus: "not-in-catalog", reason: "not in catalog", emitterActors: 0, placements: [], notDrawn: [] });
    expect(playbackRootsInScene()).toEqual([]);
  });

  it("lists a component whose placement the manifest does not record as skill-effect-placement-unresolved and prepares nothing", async () => {
    const { presentation, playbackRootsInScene } = presentedSkill(9, 1, []);
    const inspection = await presentation.present(castOf(9, 1));
    expect(inspection).toMatchObject({ emitterActors: 0, placements: [],
      notDrawn: [{ object: spriteFixture.components[0]!.object, reason: "skill-effect-placement-unresolved" }] });
    await flushLoads();
    expect(playbackRootsInScene()).toEqual([]);
  });

  it("leaves a ShotActions target placement unplaced as skill-effect-anchor-unavailable:target when the shot has no target", async () => {
    const targetStage: EffectStageRecord = { ...casterStage(actorObject), stage: "ShotActions",
      effectiveProperties: { ...casterStage(actorObject).effectiveProperties, bSpawnOnTarget: true } };
    const { presentation, lastCast } = presentedSkill(10, 1, [targetStage]);
    const cast = castOf(10, 1);
    expect(await presentation.present(cast)).toMatchObject({ emitterActors: 1, notDrawn: [],
      placements: [{ actorObject, side: "target", sourceStage: "ShotActions" }] });
    presentation.observeStage({ event: cast, transition: initTransition });
    presentation.observeStage({ event: cast, transition: shotTransition });
    expect(lastCast().actors).toEqual([]);
    expect(lastCast().unplaced).toEqual([{ actorObject, stage: "shot", reason: "skill-effect-anchor-unavailable:target" }]);
  });

  it("lists an unported LocateEffect stage as not drawn with its stage name", async () => {
    const { presentation } = presentedSkill(14, 1, [{ ...casterStage(actorObject), stage: "ChannelingActions" }]);
    expect(await presentation.present(castOf(14, 1))).toMatchObject({ emitterActors: 0, placements: [],
      notDrawn: [{ object: actorObject, reason: "skill-effect-locate-stage-unported:ChannelingActions" }] });
  });

  it("carries the named gaps of the catalog index beside the feature gaps of the emitters its stages will spawn", async () => {
    const beamGapReason = "emitter-class-unported:Engine.BeamEmitter";
    const { presentation } = presentedSkill(12, 1, [casterStage(actorObject)], [beamGapReason]);
    expect(await presentation.present(castOf(12, 1))).toMatchObject({ emitterActors: 1, namedGaps: [beamGapReason], featureGaps: [
      `${spriteFixture.components[0]!.object} emitter-feature-unported:BlendBetweenSubdivisions`,
      `${spriteFixture.components[0]!.object} emitter-feature-unported:UseDirectionAs`,
    ] });
    expect(await presentation.present(castOf(13, 1))).toMatchObject({ catalogStatus: "not-in-catalog", namedGaps: [] });
  });

  it("lists an actor whose emitter record does not parse as not drawn and still presents and spawns the other actor", async () => {
    const malformedActorObject = `${actorObject}Malformed`, malformedComponentObject = `${malformedActorObject}.SpriteEmitter0`;
    const { presentation, lastCast } = presentedSkill(15, 1, [casterStage(actorObject), casterStage(malformedActorObject)]);
    const manifestSha256 = "5".repeat(64), healthyBundle = bundlesByManifestSha256.get(manifestSha256)!;
    bundlesByManifestSha256.set(manifestSha256, { ...healthyBundle, manifest: { ...healthyBundle.manifest,
      actors: [...healthyBundle.manifest.actors, { ...healthyBundle.manifest.actors[0]!, object: malformedActorObject }],
      components: [...healthyBundle.manifest.components, { ...healthyBundle.manifest.components[0]!, object: malformedComponentObject, actor: malformedActorObject,
        properties: {}, effectiveProperties: {} }] } });
    const cast = castOf(15, 1);
    const inspection = await presentation.present(cast);
    expect(inspection).toMatchObject({ reason: null, emitterActors: 1, placements: [{ actorObject, source: "locate-effect", side: "caster" }] });
    expect(inspection.notDrawn).toEqual([{ object: malformedActorObject, reason: expect.stringMatching(/^Emitter record .*SpriteEmitter0: field .* has no Interlude class default/) }]);
    expect(inspection.featureGaps).toEqual([`${spriteFixture.components[0]!.object} emitter-feature-unported:BlendBetweenSubdivisions`,
      `${spriteFixture.components[0]!.object} emitter-feature-unported:UseDirectionAs`]);
    await flushLoads();
    expect(presentation.effectsInspection()).toMatchObject({ preparedActorPlaybacks: [actorObject], playbackPreparationFailures: [] });
    presentation.observeStage({ event: cast, transition: initTransition });
    await flushLoads();
    expect(lastCast().actors).toMatchObject([{ actorObject, stage: "init", status: "playing" }]);
  });

  it("lists a LocateEffect actor whose emitter actor record does not parse as not drawn and still presents the other actor", async () => {
    const malformedActorObject = `${actorObject}Malformed`;
    const { presentation } = presentedSkill(16, 1, [casterStage(actorObject), casterStage(malformedActorObject)]);
    const manifestSha256 = "6".repeat(64), healthyBundle = bundlesByManifestSha256.get(manifestSha256)!, healthyActor = healthyBundle.manifest.actors[0]!;
    bundlesByManifestSha256.set(manifestSha256, { ...healthyBundle, manifest: { ...healthyBundle.manifest,
      actors: [...healthyBundle.manifest.actors, { ...healthyActor, object: malformedActorObject, properties: { ...healthyActor.properties, bRotEmitter: true },
        effectiveProperties: Object.fromEntries(Object.entries(healthyActor.effectiveProperties).filter(([name]) => name !== "bRotEmitter")) }] } });
    const inspection = await presentation.present(castOf(16, 1));
    expect(inspection).toMatchObject({ reason: null, emitterActors: 1, placements: [{ actorObject, source: "locate-effect", side: "caster" }] });
    expect(inspection.notDrawn).toEqual([{ object: malformedActorObject, reason: `Emitter record ${malformedActorObject}: authored field bRotEmitter is missing from effectiveProperties.` }]);
  });

  it("keeps the actors of a superseded cast that no stop reached and destroys every spawned actor when the presentation is disposed", async () => {
    const { presentation, lastCast, playbackRootsInScene } = presentedSkill(11, 1, [casterStage(actorObject)]);
    const first = castOf(11, 1), second = castOf(11, 1);
    await presentation.present(first);
    presentation.observeStage({ event: first, transition: initTransition });
    await presentation.present(second);
    expect(lastCast().actors).toEqual([]);
    presentation.observeStage({ event: second, transition: initTransition });
    await flushLoads();
    expect(presentation.effectsInspection().liveActors).toBe(2);
    presentation.dispose();
    expect(presentation.effectsInspection().liveActors).toBe(0);
    expect(playbackRootsInScene()).toEqual([]);
  });
});
