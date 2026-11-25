import { fillDirect3dDirectionalLightRecord, halfColourType, type Direct3dLightRecord } from "../../../environment/model/direct3dLightRecordFill";
import { DYNAMIC_LIGHT_CONSTANTS } from "../../../environment/model/lightmapRebuild/dynamicLightEngineConstants";
import { resolvedResult, type NativeVector3 } from "../../../environment/model/lightmapRebuild/lightmapRebuildTypes";
import { rotatorVector } from "../../../environment/model/lightmapRebuild/rotatorVector";
import { worldLightRadius } from "../../../environment/model/lightmapRebuild/worldLightRadius";
import type { GatheredHardwareLight } from "../../../environment/model/staticMeshHardwareLightGather";
import type { HardwareLightImportanceSource } from "../../../environment/model/staticMeshHardwareLightImportance";
import { sunLightEffect } from "../../../environment/model/staticMeshHardwareLightImportance";
import { STATIC_MESH_HARDWARE_LIGHTING_CONSTANTS } from "../../../environment/model/staticMeshHardwareLightingEngineConstants";
import type { HardwareLightAdmissionFlags } from "../../../environment/model/staticMeshHardwareLightSelection";
import type { NativePlane } from "../../../environment/model/nativePlane";
import type { RotatorUnits } from "../../../shared/math/rotator";
import { resolveLightActorColour, type LightActorColourEnvironment } from "./lightActorColour";
import type { TileLightActorRecord } from "./lightmapRebuildActors";
import { isMovableSunLight, movableSunState } from "./movableSunState";
import type { RebuildLightEnvironment } from "./rebuildShadowLights";
import { allFieldsResolved, readBooleanField, readByteField, readNumberField, readRotatorField, readVectorField, type RebuildFieldResult } from "./rebuildFieldReaders";
import { dynamicLightCacheFlags } from "./staticMeshLightCacheGate";

export interface StaticMeshHardwareLight extends GatheredHardwareLight, HardwareLightImportanceSource, HardwareLightAdmissionFlags {
  readonly lightType: number;
  readonly actor: TileLightActorRecord;
}

export interface ScoredStaticMeshHardwareLight extends StaticMeshHardwareLight {
  readonly score: number;
  readonly cacheTarget: boolean;
}

export interface StaticMeshHardwareSunLight extends Pick<RebuildLightEnvironment, "hour" | "dayPart"> {
  readonly exportIndex: number;
  readonly rotation: RotatorUnits;
  readonly record: Direct3dLightRecord;
}

export const staticMeshHardwareLightReasons = {
  timeVaryingColour: "static-mesh-hardware-light-time-varying-colour-unported",
  lightType7TimeSeconds: "static-mesh-hardware-light-type7-time-seconds-unverified",
  movableSunCountPrefix: "static-mesh-hardware-movable-sun-count:",
} as const;

const modulatedLightType = DYNAMIC_LIGHT_CONSTANTS.lightTypeMultipliers.value.modulated;
const { capturedOverbrightLighting } = STATIC_MESH_HARDWARE_LIGHTING_CONSTANTS;

const lightOwner = (actor: TileLightActorRecord) => ({ fields: actor.fields, reasonPrefix: "static-mesh-hardware-light", label: `light ${actor.object}` });

function hardwareLightOf(actor: TileLightActorRecord): RebuildFieldResult<StaticMeshHardwareLight> {
  const owner = lightOwner(actor);
  const read = allFieldsResolved({ effect: readByteField(owner, "LightEffect"), lightType: readByteField(owner, "LightType"), position: readVectorField(owner, "Location"),
    lightRadius: readNumberField(owner, "LightRadius"), brightness: readNumberField(owner, "LightBrightness"), cone: readByteField(owner, "LightCone"),
    rotation: readRotatorField(owner, "Rotation"), specialLit: readBooleanField(owner, "bSpecialLit") });
  if (read.status !== "resolved") return read;
  const flags = dynamicLightCacheFlags(owner);
  if (flags.status !== "resolved") return flags;
  const { effect, lightType, position, lightRadius, brightness, cone, rotation, specialLit } = read.value;
  const direction: NativeVector3 = rotatorVector(rotation);
  return resolvedResult({ exportIndex: actor.exportIndex, actor, effect, lightType, position, direction, radius: worldLightRadius(lightRadius), brightness, cone, specialLit,
    ...flags.value });
}

export function resolveStaticMeshHardwareLights(actors: readonly TileLightActorRecord[]): ReadonlyMap<number, RebuildFieldResult<StaticMeshHardwareLight>> {
  return new Map(actors.map(actor => [actor.exportIndex, hardwareLightOf(actor)]));
}

export interface RenderLevelSeed {
  readonly actor: TileLightActorRecord;
  readonly light: RebuildFieldResult<StaticMeshHardwareLight>;
}

function isSeededDynamicLight(light: StaticMeshHardwareLight): boolean {
  return light.lightType !== STATIC_MESH_HARDWARE_LIGHTING_CONSTANTS.noneLightType.value && (light.dynamicFlag || light.changedFlag);
}

function renderLevelSeedOf(actor: TileLightActorRecord, light: RebuildFieldResult<StaticMeshHardwareLight>): RebuildFieldResult<StaticMeshHardwareLight> | null {
  const isStatic = readBooleanField(lightOwner(actor), "bStatic");
  if (isStatic.status !== "resolved") return isStatic;
  if (isStatic.value) return null;
  return light.status !== "resolved" || isSeededDynamicLight(light.value) ? light : null;
}

export function renderLevelSeeds(actors: readonly TileLightActorRecord[], lights: ReadonlyMap<number, RebuildFieldResult<StaticMeshHardwareLight>>):
  readonly RenderLevelSeed[] {
  return actors.flatMap(actor => {
    const light = renderLevelSeedOf(actor, lights.get(actor.exportIndex)!);
    return light === null ? [] : [{ actor, light }];
  });
}

export function movableSunHardwareLights(actors: readonly TileLightActorRecord[], lights: ReadonlyMap<number, RebuildFieldResult<StaticMeshHardwareLight>>):
  RebuildFieldResult<StaticMeshHardwareLight>[] {
  return actors.flatMap(actor => {
    const light = lights.get(actor.exportIndex)!;
    return isMovableSunLight(actor) && (light.status !== "resolved" || light.value.effect === sunLightEffect) ? [light] : [];
  });
}

export function staticMeshHardwareSunLight(movableSuns: readonly RebuildFieldResult<StaticMeshHardwareLight>[], levelBrightness: number,
  environment: RebuildLightEnvironment): RebuildFieldResult<StaticMeshHardwareSunLight> {
  if (movableSuns.length !== 1) return { status: "unresolved", reason: `${staticMeshHardwareLightReasons.movableSunCountPrefix}${movableSuns.length}` };
  const movableSun = movableSuns[0]!;
  if (movableSun.status !== "resolved") return movableSun;
  const sun = movableSun.value;
  const colour = resolveLightActorColour(lightOwner(sun.actor), sun.lightType, levelBrightness, environment);
  if (colour.status !== "resolved") return colour;
  const { rotation, direction } = movableSunState(environment);
  return resolvedResult({ exportIndex: sun.exportIndex, hour: environment.hour, dayPart: environment.dayPart, rotation,
    record: fillDirect3dDirectionalLightRecord({ direction, colour: colour.value }, halfColourType, capturedOverbrightLighting.value) });
}

export function staticMeshHardwareLightColour(light: StaticMeshHardwareLight, levelBrightness: number, environment: LightActorColourEnvironment):
  RebuildFieldResult<NativePlane> {
  const owner = lightOwner(light.actor);
  const timeVarying = allFieldsResolved({ timeLight: readBooleanField(owner, "bTimeLight"), sunlightColour: readBooleanField(owner, "bSunlightColor") });
  if (timeVarying.status !== "resolved") return timeVarying;
  if (timeVarying.value.timeLight || timeVarying.value.sunlightColour) return { status: "unresolved", reason: staticMeshHardwareLightReasons.timeVaryingColour };
  if (light.lightType === modulatedLightType) return { status: "unresolved", reason: staticMeshHardwareLightReasons.lightType7TimeSeconds };
  return resolveLightActorColour(owner, light.lightType, levelBrightness, environment);
}
