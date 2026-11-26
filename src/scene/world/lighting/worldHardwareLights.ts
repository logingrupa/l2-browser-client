import { DYNAMIC_LIGHT_CONSTANTS } from "../../../environment/model/lightmapRebuild/dynamicLightEngineConstants";
import { resolvedResult, type NativeVector3 } from "../../../environment/model/lightmapRebuild/lightmapRebuildTypes";
import { rotatorVector } from "../../../environment/model/lightmapRebuild/rotatorVector";
import { worldLightRadius } from "../../../environment/model/lightmapRebuild/worldLightRadius";
import type { GatheredHardwareLight } from "../../../environment/model/hardwareReceiverLightGather";
import type { ScoredHardwareLight } from "../../../environment/model/hardwareLightCache";
import { sunLightEffect, type HardwareLightImportanceSource } from "../../../environment/model/hardwareLightImportance";
import { HARDWARE_LIGHTING_ENGINE_CONSTANTS } from "../../../environment/model/hardwareLightingEngineConstants";
import type { NativePlane } from "../../../environment/model/nativePlane";
import type { RotatorUnits } from "../../../shared/math/rotator";
import { resolveLightActorColour, type LightActorColourEnvironment } from "./lightActorColour";
import type { TileLightActorRecord } from "./lightmapRebuildActors";
import { isMovableSunLight, movableSunState } from "./movableSunState";
import type { RebuildLightEnvironment } from "./rebuildShadowLights";
import { allFieldsResolved, readBooleanField, readByteField, readNumberField, readRotatorField, readVectorField, type RebuildFieldResult } from "./rebuildFieldReaders";
import { dynamicLightCacheFlags, type DynamicLightCacheFlags } from "./staticMeshLightCacheGate";

export interface WorldHardwareLight extends GatheredHardwareLight, HardwareLightImportanceSource, DynamicLightCacheFlags {
  readonly lightType: number;
  readonly actor: TileLightActorRecord;
}

export interface ScoredWorldHardwareLight extends WorldHardwareLight, ScoredHardwareLight {}

export interface MovableSunHardwareSource extends Pick<RebuildLightEnvironment, "hour" | "dayPart"> {
  readonly exportIndex: number;
  readonly rotation: RotatorUnits;
  readonly direction: NativeVector3;
  readonly colour: NativePlane;
}

export const worldHardwareLightReasons = {
  timeVaryingColour: "static-mesh-hardware-light-time-varying-colour-unported",
  lightType7TimeSeconds: "static-mesh-hardware-light-type7-time-seconds-unverified",
  movableSunCountPrefix: "static-mesh-hardware-movable-sun-count:",
} as const;

const modulatedLightType = DYNAMIC_LIGHT_CONSTANTS.lightTypeMultipliers.value.modulated;

const lightOwner = (actor: TileLightActorRecord) => ({ fields: actor.fields, reasonPrefix: "static-mesh-hardware-light", label: `light ${actor.object}` });

function hardwareLightOf(actor: TileLightActorRecord): RebuildFieldResult<WorldHardwareLight> {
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

export function resolveWorldHardwareLights(actors: readonly TileLightActorRecord[]): ReadonlyMap<number, RebuildFieldResult<WorldHardwareLight>> {
  return new Map(actors.map(actor => [actor.exportIndex, hardwareLightOf(actor)]));
}

export interface RenderLevelSeed {
  readonly actor: TileLightActorRecord;
  readonly light: RebuildFieldResult<WorldHardwareLight>;
}

function isSeededDynamicLight(light: WorldHardwareLight): boolean {
  return light.lightType !== HARDWARE_LIGHTING_ENGINE_CONSTANTS.noneLightType.value && (light.dynamicFlag || light.changedFlag);
}

function renderLevelSeedOf(actor: TileLightActorRecord, light: RebuildFieldResult<WorldHardwareLight>): RebuildFieldResult<WorldHardwareLight> | null {
  const isStatic = readBooleanField(lightOwner(actor), "bStatic");
  if (isStatic.status !== "resolved") return isStatic;
  if (isStatic.value) return null;
  return light.status !== "resolved" || isSeededDynamicLight(light.value) ? light : null;
}

export function renderLevelSeeds(actors: readonly TileLightActorRecord[], lights: ReadonlyMap<number, RebuildFieldResult<WorldHardwareLight>>):
  readonly RenderLevelSeed[] {
  return actors.flatMap(actor => {
    const light = renderLevelSeedOf(actor, lights.get(actor.exportIndex)!);
    return light === null ? [] : [{ actor, light }];
  });
}

export function movableSunHardwareLights(actors: readonly TileLightActorRecord[], lights: ReadonlyMap<number, RebuildFieldResult<WorldHardwareLight>>):
  RebuildFieldResult<WorldHardwareLight>[] {
  return actors.flatMap(actor => {
    const light = lights.get(actor.exportIndex)!;
    return isMovableSunLight(actor) && (light.status !== "resolved" || light.value.effect === sunLightEffect) ? [light] : [];
  });
}

export function movableSunHardwareSource(movableSuns: readonly RebuildFieldResult<WorldHardwareLight>[], levelBrightness: number,
  environment: RebuildLightEnvironment): RebuildFieldResult<MovableSunHardwareSource> {
  if (movableSuns.length !== 1) return { status: "unresolved", reason: `${worldHardwareLightReasons.movableSunCountPrefix}${movableSuns.length}` };
  const movableSun = movableSuns[0]!;
  if (movableSun.status !== "resolved") return movableSun;
  const sun = movableSun.value;
  const colour = resolveLightActorColour(lightOwner(sun.actor), sun.lightType, levelBrightness, environment);
  if (colour.status !== "resolved") return colour;
  const { rotation, direction } = movableSunState(environment);
  return resolvedResult({ exportIndex: sun.exportIndex, hour: environment.hour, dayPart: environment.dayPart, rotation, direction, colour: colour.value });
}

export function worldHardwareLightColour(light: WorldHardwareLight, levelBrightness: number, environment: LightActorColourEnvironment):
  RebuildFieldResult<NativePlane> {
  const owner = lightOwner(light.actor);
  const timeVarying = allFieldsResolved({ timeLight: readBooleanField(owner, "bTimeLight"), sunlightColour: readBooleanField(owner, "bSunlightColor") });
  if (timeVarying.status !== "resolved") return timeVarying;
  if (timeVarying.value.timeLight || timeVarying.value.sunlightColour) return { status: "unresolved", reason: worldHardwareLightReasons.timeVaryingColour };
  if (light.lightType === modulatedLightType) return { status: "unresolved", reason: worldHardwareLightReasons.lightType7TimeSeconds };
  return resolveLightActorColour(owner, light.lightType, levelBrightness, environment);
}
