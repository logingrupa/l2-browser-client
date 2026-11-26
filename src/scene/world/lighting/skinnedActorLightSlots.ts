import { fillDirect3dDirectionalLightRecord, fillDirect3dLightRecord } from "../../../environment/model/direct3dLightRecordFill";
import { createHardwareLightCache, refreshHardwareLightCache, retainLiveHardwareLights, selectCachedHardwareLights, type HardwareLightCache } from "../../../environment/model/hardwareLightCache";
import { hardwareLightImportance, sunLightEffect } from "../../../environment/model/hardwareLightImportance";
import { HARDWARE_LIGHTING_ENGINE_CONSTANTS } from "../../../environment/model/hardwareLightingEngineConstants";
import { gatherHardwareReceiverLights } from "../../../environment/model/hardwareReceiverLightGather";
import { stationaryReceiverCacheTarget } from "../../../environment/model/hardwareSunGate";
import type { NativeVector3 } from "../../../environment/model/lightmapRebuild/lightmapRebuildTypes";
import type { NativePlane } from "../../../environment/model/nativePlane";
import { rootShiftedReceiverSphere } from "../../../environment/model/skeletalReceiverSphere";
import { direct3dAcceptedSubmissions, skinnedActorLightSubmissions } from "../../../environment/model/skinnedActorLightBinding";
import { SKINNED_ACTOR_LIGHTING_CONSTANTS } from "../../../environment/model/skinnedActorLightingConstants";
import type { CommittedSkinningLightSlot } from "../../../environment/model/skinningVertexShaderRegisters";
import { isMovableSunLight } from "./movableSunState";
import type { RebuildFieldResult } from "./rebuildFieldReaders";
import type { SkinnedActorLightingProfile } from "./skinnedActorLightingProfile";
import type { SkinnedActorRenderData } from "./skinnedActorRenderData";
import { staticMeshHardwareGaps } from "./staticMeshHardwareSlots";
import { permeatingLightsByLeaf, type WorldHardwareLightScene } from "./worldHardwareLightScene";
import type { MovableSunHardwareSource, ScoredWorldHardwareLight, WorldHardwareLight } from "./worldHardwareLights";

export interface SkinnedActorLightWorld {
  readonly lightScene: WorldHardwareLightScene;
  dynamicLeafReached(leaf: number): boolean;
  colourOf(light: WorldHardwareLight): RebuildFieldResult<NativePlane>;
  sunSource(): RebuildFieldResult<MovableSunHardwareSource>;
}

export interface SkinnedActorPose {
  readonly location: NativeVector3;
  readonly rootBoneOrigin: NativeVector3;
}

interface SkinnedActorLightSlots {
  readonly receiverSphere: NativePlane;
  readonly committedSlots: readonly CommittedSkinningLightSlot[];
  readonly slotLights: readonly (string | null)[];
  readonly gaps: readonly string[];
}

type SkinnedActorLightCache = HardwareLightCache<ScoredWorldHardwareLight>;

const skinnedActorLightSlotReasons = {
  sunNotMovableSun: "actor-sun-light-not-movable-sun",
} as const;

const { lightActorKind, overbrightLighting, worldLightColourType, direct3dSlotCount } = SKINNED_ACTOR_LIGHTING_CONSTANTS;
const { dynamicSeedLimit } = HARDWARE_LIGHTING_ENGINE_CONSTANTS;
const unboundPawnLights: readonly never[] = [];

export function createSkinnedActorLightCache(): SkinnedActorLightCache {
  return createHardwareLightCache<ScoredWorldHardwareLight>(light => light.exportIndex);
}

function sceneSeedGaps(scene: WorldHardwareLightScene): string[] {
  return [...(scene.seededCount > dynamicSeedLimit.value ? [staticMeshHardwareGaps.dynamicSeedCapOrder] : []),
    ...scene.unresolvedSeedExports.map(exportIndex => `${staticMeshHardwareGaps.dynamicSeedUnresolvedPrefix}${exportIndex}`)];
}

function committedRecord(light: ScoredWorldHardwareLight, world: SkinnedActorLightWorld, receiverSphere: NativePlane): RebuildFieldResult<CommittedSkinningLightSlot> {
  if (light.effect === sunLightEffect) {
    if (!isMovableSunLight(light.actor)) return { status: "unresolved", reason: skinnedActorLightSlotReasons.sunNotMovableSun };
    const sun = world.sunSource();
    if (sun.status !== "resolved") return sun;
    return { status: "resolved", value: fillDirect3dDirectionalLightRecord(sun.value, worldLightColourType.value, overbrightLighting.value) };
  }
  const colour = world.colourOf(light);
  if (colour.status !== "resolved") return colour;
  const fill = fillDirect3dLightRecord({ ...light, colour: colour.value }, worldLightColourType.value, overbrightLighting.value, receiverSphere);
  return { status: "resolved", value: fill.status === "filled" ? fill.record : null };
}

export function skinnedActorLightSlots(cache: SkinnedActorLightCache, profile: SkinnedActorLightingProfile, renderData: SkinnedActorRenderData,
  pose: SkinnedActorPose, world: SkinnedActorLightWorld, viewportSeconds: number): RebuildFieldResult<SkinnedActorLightSlots> {
  const scene = world.lightScene;
  const staticLights = permeatingLightsByLeaf(scene, Int32Array.from(renderData.leaves));
  if (staticLights.status !== "resolved") return staticLights;
  const receiverSphere = rootShiftedReceiverSphere(renderData.sphere, pose.rootBoneOrigin, pose.location);
  const scoreOf = (light: WorldHardwareLight): ScoredWorldHardwareLight => ({ ...light, score: hardwareLightImportance(light, receiverSphere, false),
    cacheTarget: stationaryReceiverCacheTarget(light.effect, profile) });
  const candidates = gatherHardwareReceiverLights({ sphere: receiverSphere, leaves: renderData.leaves, specialLit: profile.specialLit,
    useDynamicLights: profile.useDynamicLights, staticPassSkipped: false, sunLightAdmitted: renderData.sunAffect }, {
    staticLights: leaf => staticLights.value.get(leaf)!,
    dynamicLights: leaf => world.dynamicLeafReached(leaf) ? scene.dynamicByLeaf[leaf]! : null,
  }).map(scoreOf);
  retainLiveHardwareLights(cache, cached => {
    const current = scene.lights.get(cached.exportIndex);
    return current?.status === "resolved" && current.value.actor === cached.actor ? scoreOf(current.value) : null;
  });
  refreshHardwareLightCache(cache, candidates, viewportSeconds);
  const selected = selectCachedHardwareLights(cache, profile.maxLights).map(light => ({ ...light, kind: lightActorKind.value }));
  const committedSlots: CommittedSkinningLightSlot[] = Array.from({ length: direct3dSlotCount.value }, () => null);
  const slotLights: (string | null)[] = Array.from({ length: direct3dSlotCount.value }, () => null);
  for (const submission of direct3dAcceptedSubmissions(skinnedActorLightSubmissions(selected, profile.maxLights, unboundPawnLights))) {
    const light = submission.light;
    const record = committedRecord(light, world, receiverSphere);
    if (record.status !== "resolved") return record;
    committedSlots[submission.slot] = record.value;
    slotLights[submission.slot] = light.actor.object;
  }
  return { status: "resolved", value: { receiverSphere, committedSlots, slotLights, gaps: sceneSeedGaps(scene) } };
}
