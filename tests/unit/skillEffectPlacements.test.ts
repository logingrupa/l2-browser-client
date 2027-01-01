import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseEffectManifest, type EffectClassRecord, type EffectManifest, type EffectStageRecord } from "../../src/effects/nativeEffectComponents";
import { locateEffectPlacementInspection, recordedLocateEffectPlacements } from "../../src/effects/skillEffectPlacements";
import { locateEffectProjectileBranchUnportedGap, locateEffectShotProjectileUnportedGap } from "../../src/effects/locateEffectGapNames";

const servedIceBoltManifestSha256 = "e6ccf433fb6234b13ba3f365ed6425da8f8bfd5bc812aea7a3ceba4ee98a78cc";
const servedIceBoltManifest = parseEffectManifest(JSON.parse(readFileSync(`public/l2/effects/${servedIceBoltManifestSha256}/manifest.json`, "utf8")));
const castingActorObject = "lineageeffect.el_ice_bolt_ca", shotActorObject = "lineageeffect.el_ice_bolt_ta";

function withCastingStage(edit: (stage: EffectStageRecord) => void): EffectManifest {
  const manifest = structuredClone(servedIceBoltManifest);
  edit(manifest.stages!.find(stage => stage.effectObject === castingActorObject)!);
  return manifest;
}

const skillProjectileActorClassRecord = { object: "Engine.NSkillProjectile", superClass: "Actor" };

function withShotEffectClassSuperClass(superClass: string): EffectManifest {
  const manifest = structuredClone(servedIceBoltManifest);
  manifest.classEnums = [...manifest.classEnums!.map(classRecord => classRecord.object === shotActorObject ? { ...classRecord, superClass } : classRecord),
    skillProjectileActorClassRecord];
  return manifest;
}

describe("LocateEffect placement decode", () => {
  it("decodes the served Ice Bolt CastingActions to an init Trail on the caster whose actor has bRotEmitter and ShotActions to a shot Trail on the target", () => {
    const reads = recordedLocateEffectPlacements(servedIceBoltManifest);
    expect(reads).toEqual([
      { status: "placed", placement: { actorObject: castingActorObject, stage: "init", sourceStage: "CastingActions", side: "caster", attachMethod: "trail",
        offset: { x: 0, y: 0, z: -1 }, relativeToCylinder: true, useCharacterRotation: false, actorRotEmitter: true, sizeScale: true, onMultiTarget: false, unappliedFields: ["AttachOn", "bSizeScale"] } },
      { status: "placed", placement: { actorObject: shotActorObject, stage: "shot", sourceStage: "ShotActions", side: "target", attachMethod: "trail",
        offset: { x: 0, y: 0, z: 0 }, relativeToCylinder: true, useCharacterRotation: false, actorRotEmitter: false, sizeScale: false, onMultiTarget: true, unappliedFields: ["AttachOn", "bOnMultiTarget"] } },
    ]);
    const [casting] = reads;
    expect(casting?.status === "placed" && locateEffectPlacementInspection(casting.placement)).toEqual({ actorObject: castingActorObject, source: "locate-effect",
      side: "caster", sourceStage: "CastingActions", unappliedFields: ["AttachOn", "bSizeScale"] });
  });

  it("keeps fields it does not apply listed, drops AttachOn None from the list and decodes bUseCharacterRotation", () => {
    const manifest = withCastingStage(stage => { stage.effectiveProperties = { ...stage.effectiveProperties, AttachOn: 0, bUseCharacterRotation: true, SpawnDelay: .5 }; });
    const [casting] = recordedLocateEffectPlacements(manifest);
    expect(casting).toMatchObject({ status: "placed", placement: { attachMethod: "none", useCharacterRotation: true, unappliedFields: ["SpawnDelay", "bSizeScale"] } });
  });

  it.each([
    ["is not a boolean", { bRotEmitter: 1 }, "field bRotEmitter is not a valid boolean value."],
    ["is authored but missing from effectiveProperties", { bRotEmitter: undefined }, "authored field bRotEmitter is missing from effectiveProperties."],
  ])("leaves only the LocateEffect placements of an actor whose emitter actor record does not parse unplaced, its bRotEmitter %s, and places the other actor", (_case, effectiveEdit, message) => {
    const manifest = structuredClone(servedIceBoltManifest);
    const castingActor = manifest.actors.find(actor => actor.object === castingActorObject)!;
    castingActor.properties = { ...castingActor.properties, bRotEmitter: true };
    castingActor.effectiveProperties = Object.fromEntries(Object.entries({ ...castingActor.effectiveProperties, ...effectiveEdit }).filter(([, value]) => value !== undefined));
    const [casting, shot] = recordedLocateEffectPlacements(manifest);
    expect(casting).toEqual({ status: "unplaced", actorObject: castingActorObject, sourceStage: "CastingActions", reason: `Emitter record ${castingActorObject}: ${message}` });
    expect(shot).toMatchObject({ status: "placed", placement: { actorObject: shotActorObject, stage: "shot" } });
  });

  it("names a LocateEffect stage other than CastingActions and ShotActions instead of placing it", () => {
    const manifest = withCastingStage(stage => { stage.stage = "ChannelingActions"; });
    expect(recordedLocateEffectPlacements(manifest)[0]).toEqual({ status: "unplaced", actorObject: castingActorObject, sourceStage: "ChannelingActions",
      reason: "skill-effect-locate-stage-unported:ChannelingActions" });
  });

  it("names an ExplosionActions LocateEffect, whose notify actor is the skill projectile, by the unported projectile branch", () => {
    const manifest = withCastingStage(stage => { stage.stage = "ExplosionActions"; });
    expect(recordedLocateEffectPlacements(manifest)[0]).toEqual({ status: "unplaced", actorObject: castingActorObject, sourceStage: "ExplosionActions",
      reason: `${locateEffectProjectileBranchUnportedGap}:ExplosionActions` });
  });

  it("names a ShotActions LocateEffect whose EffectClass is an NSkillProjectile subclass by the unported TriggerShot projectile and keeps the Emitter el_ice_bolt_ta placed", () => {
    expect(servedIceBoltManifest.classEnums!.find(classRecord => classRecord.object === shotActorObject)).toEqual({ object: shotActorObject, superClass: "Emitter",
      enums: expect.anything() });
    expect(recordedLocateEffectPlacements(servedIceBoltManifest)[1]).toMatchObject({ status: "placed", placement: { actorObject: shotActorObject, stage: "shot" } });
    const [casting, shot] = recordedLocateEffectPlacements(withShotEffectClassSuperClass("NSkillProjectile"));
    expect(shot).toEqual({ status: "unplaced", actorObject: shotActorObject, sourceStage: "ShotActions", reason: `${locateEffectShotProjectileUnportedGap}:ShotActions` });
    expect(casting).toMatchObject({ status: "placed", placement: { actorObject: castingActorObject, stage: "init" } });
  });

  it.each([
    ["an empty superclass name", { superClass: "" }],
    ["a numeric superclass", { superClass: 1 }],
    ["no class object", { object: undefined }],
  ])("refuses a class record with %s at the manifest boundary", (_label, patch) => {
    const manifest = structuredClone(servedIceBoltManifest);
    manifest.classEnums![0] = { ...manifest.classEnums![0]!, ...patch } as EffectClassRecord;
    expect(() => parseEffectManifest(manifest)).toThrow(/invalid class record/);
  });

  it.each([
    ["a missing EffectClass class record", (manifest: EffectManifest) => { manifest.classEnums = manifest.classEnums!.filter(classRecord => classRecord.object !== shotActorObject); }],
    ["a superclass with no class record", (manifest: EffectManifest) => { manifest.classEnums = withShotEffectClassSuperClass("UnrecordedClass").classEnums!; }],
    ["no class records", (manifest: EffectManifest) => { delete manifest.classEnums; }],
  ])("refuses a ShotActions LocateEffect with %s", (_label, edit) => {
    const manifest = structuredClone(servedIceBoltManifest);
    edit(manifest);
    expect(() => recordedLocateEffectPlacements(manifest)).toThrow(/ShotActions EffectClass class chain is malformed/);
  });

  it.each([
    ["AttachOn 8", { AttachOn: 8 }, /AttachOn is malformed/],
    ["a fractional AttachOn", { AttachOn: 1.5 }, /AttachOn is malformed/],
    ["an offset without Z", { offset: { X: 0, Y: 0 } }, /offset is malformed/],
    ["a string bSizeScale", { bSizeScale: "true" }, /bSizeScale is malformed/],
    ["a numeric bUseCharacterRotation", { bUseCharacterRotation: 1 }, /bUseCharacterRotation is malformed/],
  ])("refuses %s", (_label, patch, message) => {
    const manifest = withCastingStage(stage => { stage.effectiveProperties = { ...stage.effectiveProperties, ...patch }; });
    expect(() => recordedLocateEffectPlacements(manifest)).toThrow(message);
  });
});
