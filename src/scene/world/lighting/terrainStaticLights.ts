import { DYNAMIC_LIGHT_CONSTANTS } from "../../../environment/model/lightmapRebuild/dynamicLightEngineConstants";
import { resolvedResult } from "../../../environment/model/lightmapRebuild/lightmapRebuildTypes";
import { lightSamplerForEffect } from "../../../environment/model/lightSampleIntensity";
import type { TerrainStaticLight } from "../../../environment/model/terrainStaticLight";
import { resolveLightActorColour } from "./lightActorColour";
import { resolveLightActorSampler } from "./lightActorSampler";
import type { LightActorRecords, TileLightActorRecord } from "./lightmapRebuildActors";
import { allFieldsResolved, readBooleanField, readByteField, type RebuildFieldOwner, type RebuildFieldResult } from "./rebuildFieldReaders";
import { rebuildLevelBrightness, type RebuildLightEnvironment } from "./rebuildShadowLights";

export type TerrainStaticLightResolution = RebuildFieldResult<TerrainStaticLight>;
export type TerrainStaticLightResolver = (reference: number) => TerrainStaticLightResolution;

export const terrainStaticLightReasons = {
  recordAbsentPrefix: "terrain-static-light-record-absent:",
  typeUnverifiedPrefix: "terrain-static-light-type-unverified:",
  effectUnportedPrefix: "terrain-static-light-effect-unported:",
  sunlightColourUnverified: "terrain-static-light-sunlight-colour-unverified",
  timeLightUnported: "terrain-static-light-time-light-unported",
} as const;

const steadyLightType = DYNAMIC_LIGHT_CONSTANTS.lightTypeMultipliers.value.steady;

function terrainLightOwner(actor: TileLightActorRecord): RebuildFieldOwner {
  return { fields: actor.fields, reasonPrefix: "terrain-static-light", label: `light ${actor.object}` };
}

function resolveTerrainStaticLight(actor: TileLightActorRecord, levelBrightness: () => RebuildFieldResult<number>, environment: RebuildLightEnvironment):
  TerrainStaticLightResolution {
  const owner = terrainLightOwner(actor);
  const lightType = readByteField(owner, "LightType");
  if (lightType.status !== "resolved") return lightType;
  if (lightType.value !== steadyLightType) return { status: "unresolved", reason: `${terrainStaticLightReasons.typeUnverifiedPrefix}${lightType.value}` };
  const lightEffect = readByteField(owner, "LightEffect");
  if (lightEffect.status !== "resolved") return lightEffect;
  const samplerEffect = lightSamplerForEffect(lightEffect.value);
  if (samplerEffect.status !== "resolved") return { status: "unresolved", reason: `${terrainStaticLightReasons.effectUnportedPrefix}${lightEffect.value}` };
  const flags = allFieldsResolved({ sunlightColour: readBooleanField(owner, "bSunlightColor"), timeLight: readBooleanField(owner, "bTimeLight") });
  if (flags.status !== "resolved") return flags;
  if (flags.value.sunlightColour) return { status: "unresolved", reason: terrainStaticLightReasons.sunlightColourUnverified };
  if (flags.value.timeLight) return { status: "unresolved", reason: terrainStaticLightReasons.timeLightUnported };
  const sampler = resolveLightActorSampler(actor, owner, samplerEffect.value, environment);
  if (sampler.status !== "resolved") return sampler;
  const brightness = levelBrightness();
  if (brightness.status !== "resolved") return brightness;
  const colour = resolveLightActorColour(owner, lightType.value, brightness.value, environment);
  if (colour.status !== "resolved") return colour;
  return resolvedResult({ colour: colour.value, sampler: sampler.value });
}

export function terrainStaticLightResolver(lightActors: LightActorRecords, environment: RebuildLightEnvironment): TerrainStaticLightResolver {
  const lightsByExportIndex = new Map(lightActors.lights.map(light => [light.exportIndex, light]));
  const resolved = new Map<number, TerrainStaticLightResolution>();
  let levelBrightness: RebuildFieldResult<number> | null = null;
  const brightnessOnce = () => (levelBrightness ??= rebuildLevelBrightness(lightActors.levelInfos));
  return reference => {
    const known = resolved.get(reference);
    if (known !== undefined) return known;
    const actor = lightsByExportIndex.get(reference);
    const resolution: TerrainStaticLightResolution = actor === undefined
      ? { status: "unresolved", reason: `${terrainStaticLightReasons.recordAbsentPrefix}${reference}` }
      : resolveTerrainStaticLight(actor, brightnessOnce, environment);
    resolved.set(reference, resolution);
    return resolution;
  };
}
