import type { Vector3 as SourceVector3 } from "../shared/math/vector3";
import { effectObject, type EffectClassRecord, type EffectManifest, type EffectStageRecord } from "./nativeEffectComponents";
import { locateEffectProjectileBranchUnportedGap, locateEffectShotProjectileUnportedGap } from "./locateEffectGapNames";
import { EmitterRecordError, readEmitterActorRotEmitter } from "./particles/sim/emitterRecords";

export type SkillEffectAnchorSide = "caster" | "target";

export interface SkillEffectPlacement {
  readonly actorObject: string;
  readonly source: "locate-effect" | "dispatch-stage";
  readonly side: SkillEffectAnchorSide;
  readonly sourceStage: string;
  readonly unappliedFields: readonly string[];
}

export type LocateEffectStage = "init" | "shot";

export const locateEffectAttachMethods = ["none", "right-hand", "left-hand", "specified-bone", "specified-alias", "trail", "right-foot", "left-foot"] as const;

export type LocateEffectAttachMethod = typeof locateEffectAttachMethods[number];

export interface LocateEffectPlacement {
  readonly actorObject: string;
  readonly stage: LocateEffectStage;
  readonly sourceStage: string;
  readonly side: SkillEffectAnchorSide;
  readonly attachMethod: LocateEffectAttachMethod;
  readonly offset: SourceVector3;
  readonly relativeToCylinder: boolean;
  readonly useCharacterRotation: boolean;
  readonly actorRotEmitter: boolean;
  readonly sizeScale: boolean;
  readonly onMultiTarget: boolean;
  readonly unappliedFields: readonly string[];
}

export type LocateEffectPlacementRead =
  | { readonly status: "placed"; readonly placement: LocateEffectPlacement }
  | { readonly status: "unplaced"; readonly actorObject: string; readonly sourceStage: string; readonly reason: string };

export const locateEffectActionClass = "Engine.SkillAction_LocateEffect";
export const locateEffectRelativeToCylinderDefault = {
  value: true,
  source: "rea-in/20261129-power-strike-cast-pc1-verify report.md:47 default-relative-to-cylinder: bRelativeToCylinder defaults to true",
} as const;
const skillProjectileClassObject = "engine.nskillprojectile";
const triggerShotSourceStage = "ShotActions";
const locateEffectStageOfSourceStage: Readonly<Record<string, LocateEffectStage>> = { CastingActions: "init", ShotActions: "shot" };
const skillProjectileNotifySourceStages: ReadonlySet<string> = new Set(["ExplosionActions"]);
const zeroOffset: SourceVector3 = { x: 0, y: 0, z: 0 };
const alwaysAppliedFields: ReadonlySet<string> = new Set(["EffectClass", "bSpawnOnTarget", "offset", "bRelativeToCylinder", "bUseCharacterRotation"]);
const appliedWhenFalseFields: ReadonlySet<string> = new Set(["bSizeScale", "bOnMultiTarget"]);
const appliedAttachOnValue = 0;

function requireLocateEffectField(condition: unknown, stage: EffectStageRecord, field: string): asserts condition {
  if (!condition) throw new Error(`LocateEffect placement: ${stage.effectObject} ${stage.stage} ${field} is malformed in the effect manifest.`);
}

function booleanFieldOf(stage: EffectStageRecord, field: string, absentValue: boolean): boolean {
  const value = stage.effectiveProperties[field];
  if (value === undefined) return absentValue;
  requireLocateEffectField(typeof value === "boolean", stage, field);
  return value;
}

function attachMethodOf(stage: EffectStageRecord): LocateEffectAttachMethod {
  const value = stage.effectiveProperties.AttachOn ?? appliedAttachOnValue;
  requireLocateEffectField(typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value < locateEffectAttachMethods.length, stage, "AttachOn");
  return locateEffectAttachMethods[value]!;
}

function offsetOf(stage: EffectStageRecord): SourceVector3 {
  const value = stage.effectiveProperties.offset;
  if (value === undefined) return zeroOffset;
  requireLocateEffectField(effectObject(value), stage, "offset");
  const { X: x, Y: y, Z: z } = value;
  requireLocateEffectField(typeof x === "number" && typeof y === "number" && typeof z === "number" && [x, y, z].every(Number.isFinite), stage, "offset");
  return { x, y, z };
}

function unappliedFieldsOf(stage: EffectStageRecord): string[] {
  return Object.entries(stage.effectiveProperties).filter(([field, value]) => {
    if (alwaysAppliedFields.has(field)) return false;
    if (appliedWhenFalseFields.has(field)) return value !== false;
    return field !== "AttachOn" || value !== appliedAttachOnValue;
  }).map(([field]) => field).sort();
}

function classShortNameOf(classObject: string): string {
  return classObject.slice(classObject.lastIndexOf(".") + 1);
}

function classRecordMatching(classRecords: readonly EffectClassRecord[], stage: EffectStageRecord, matches: (classObject: string) => boolean): EffectClassRecord {
  const matching = classRecords.filter(classRecord => matches(classRecord.object.toLowerCase()));
  requireLocateEffectField(matching.length === 1, stage, "EffectClass class chain");
  return matching[0]!;
}

function effectClassChainOf(classRecords: readonly EffectClassRecord[], stage: EffectStageRecord): string[] {
  const effectClassObject = stage.effectObject.toLowerCase();
  const chain = [classRecordMatching(classRecords, stage, classObject => classObject === effectClassObject)];
  for (let superClass = chain[0]!.superClass; superClass !== null; superClass = chain.at(-1)!.superClass) {
    const superClassName = superClass.toLowerCase();
    const parent = classRecordMatching(classRecords, stage, classObject => classShortNameOf(classObject) === superClassName);
    requireLocateEffectField(!chain.includes(parent), stage, "EffectClass class chain");
    chain.push(parent);
  }
  return chain.map(classRecord => classRecord.object.toLowerCase());
}

function unportedLocateStageReason(sourceStage: string): string {
  const unported = skillProjectileNotifySourceStages.has(sourceStage) ? locateEffectProjectileBranchUnportedGap : "skill-effect-locate-stage-unported";
  return `${unported}:${sourceStage}`;
}

type EffectActorRotEmitterRead =
  | { readonly status: "read"; readonly rotEmitter: boolean }
  | { readonly status: "unread"; readonly reason: string };

function readEffectActorRotEmitter(actor: EffectManifest["actors"][number]): EffectActorRotEmitterRead {
  try {
    return { status: "read", rotEmitter: readEmitterActorRotEmitter({ object: actor.object, properties: actor.properties ?? {}, effectiveProperties: actor.effectiveProperties }) };
  } catch (failure) {
    if (!(failure instanceof EmitterRecordError)) throw failure;
    return { status: "unread", reason: failure.message };
  }
}

function locateEffectPlacementOf(actor: EffectManifest["actors"][number], actorRotEmitter: EffectActorRotEmitterRead, stage: EffectStageRecord,
  classRecords: readonly EffectClassRecord[]): LocateEffectPlacementRead {
  const actorObject = actor.object;
  const locateStage = locateEffectStageOfSourceStage[stage.stage];
  if (locateStage === undefined) return { status: "unplaced", actorObject, sourceStage: stage.stage, reason: unportedLocateStageReason(stage.stage) };
  if (stage.stage === triggerShotSourceStage && effectClassChainOf(classRecords, stage).includes(skillProjectileClassObject)) {
    return { status: "unplaced", actorObject, sourceStage: stage.stage, reason: `${locateEffectShotProjectileUnportedGap}:${stage.stage}` };
  }
  if (actorRotEmitter.status === "unread") return { status: "unplaced", actorObject, sourceStage: stage.stage, reason: actorRotEmitter.reason };
  const spawnOnTarget = booleanFieldOf(stage, "bSpawnOnTarget", false);
  return { status: "placed", placement: {
    actorObject, stage: locateStage, sourceStage: stage.stage, side: spawnOnTarget ? "target" : "caster", attachMethod: attachMethodOf(stage),
    offset: offsetOf(stage), relativeToCylinder: booleanFieldOf(stage, "bRelativeToCylinder", locateEffectRelativeToCylinderDefault.value),
    useCharacterRotation: booleanFieldOf(stage, "bUseCharacterRotation", false),
    actorRotEmitter: actorRotEmitter.rotEmitter,
    sizeScale: booleanFieldOf(stage, "bSizeScale", false), onMultiTarget: booleanFieldOf(stage, "bOnMultiTarget", false), unappliedFields: unappliedFieldsOf(stage),
  } };
}

export function recordedLocateEffectPlacements(manifest: EffectManifest): readonly LocateEffectPlacementRead[] {
  return manifest.actors.flatMap(actor => {
    const locateStages = (manifest.stages ?? []).filter(stage => stage.class === locateEffectActionClass && stage.effectObject.toLowerCase() === actor.object.toLowerCase());
    if (locateStages.length === 0) return [];
    const actorRotEmitter = readEffectActorRotEmitter(actor);
    return locateStages.map(stage => locateEffectPlacementOf(actor, actorRotEmitter, stage, manifest.classEnums ?? []));
  });
}

export function locateEffectPlacementInspection(placement: LocateEffectPlacement): SkillEffectPlacement {
  return { actorObject: placement.actorObject, source: "locate-effect", side: placement.side, sourceStage: placement.sourceStage,
    unappliedFields: placement.unappliedFields };
}
