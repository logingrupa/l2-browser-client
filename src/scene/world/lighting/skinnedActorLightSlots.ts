import { fillDirect3dDirectionalLightRecord, fillDirect3dLightRecord } from "../../../environment/model/direct3dLightRecordFill";
import { createHardwareLightCache, refreshHardwareLightCache, retainLiveHardwareLights, selectCachedHardwareLights, type HardwareLightCache } from "../../../environment/model/hardwareLightCache";
import { sunLightEffect } from "../../../environment/model/hardwareLightImportance";
import type { NativeVector3 } from "../../../environment/model/lightmapRebuild/lightmapRebuildTypes";
import type { NativePlane } from "../../../environment/model/nativePlane";
import { rootShiftedReceiverSphere } from "../../../environment/model/skeletalReceiverSphere";
import { direct3dAcceptedSubmissions, skinnedActorLightSubmissions } from "../../../environment/model/skinnedActorLightBinding";
import { SKINNED_ACTOR_LIGHTING_CONSTANTS } from "../../../environment/model/skinnedActorLightingConstants";
import type { CommittedSkinningLightSlot } from "../../../environment/model/skinningVertexShaderRegisters";
import type { LeafReach } from "./bindStaticMeshHardwareLighting";
import type { DynamicLightLeafSet } from "./hardwareDynamicLightLeaves";
import { dynamicLeafSetGaps, hardwareLightSceneSeedGaps, isUnmovableSunLight, scoreHardwareReceiverLight, scoredHardwareReceiverLights } from "./hardwareReceiverLights";
import type { RebuildFieldResult } from "./rebuildFieldReaders";
import type { SkinnedActorLightingProfile } from "./skinnedActorLightingProfile";
import type { SkinnedActorRenderData } from "./skinnedActorRenderData";
import { permeatingLightsByLeaf, type WorldHardwareLightScene } from "./worldHardwareLightScene";
import type { MovableSunHardwareSource, ScoredWorldHardwareLight, WorldHardwareLight } from "./worldHardwareLights";

export interface SkinnedActorLightWorld {
  readonly lightScene: WorldHardwareLightScene;
  dynamicLeafReach(): LeafReach;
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

interface PermeatingLightsOfRenderData {
  readonly renderData: SkinnedActorRenderData;
  readonly lightScene: WorldHardwareLightScene;
  readonly lights: RebuildFieldResult<ReadonlyMap<number, readonly WorldHardwareLight[]>>;
}

interface SlotGapsOfScene {
  readonly lightScene: WorldHardwareLightScene;
  readonly leafSet: DynamicLightLeafSet;
  readonly gaps: readonly string[];
}

export interface SkinnedActorLightSlotState {
  readonly cache: HardwareLightCache<ScoredWorldHardwareLight>;
  readonly committedSlots: CommittedSkinningLightSlot[];
  readonly slotLights: (string | null)[];
  permeating: PermeatingLightsOfRenderData | null;
  slotGaps: SlotGapsOfScene | null;
}

const skinnedActorLightSlotReasons = {
  sunNotMovableSun: "actor-sun-light-not-movable-sun",
} as const;

const { lightActorKind, overbrightLighting, worldLightColourType, direct3dSlotCount } = SKINNED_ACTOR_LIGHTING_CONSTANTS;
const unboundPawnLights: readonly never[] = [];

export function createSkinnedActorLightSlotState(): SkinnedActorLightSlotState {
  return { cache: createHardwareLightCache<ScoredWorldHardwareLight>(light => light.exportIndex),
    committedSlots: Array.from({ length: direct3dSlotCount.value }, () => null), slotLights: Array.from({ length: direct3dSlotCount.value }, () => null),
    permeating: null, slotGaps: null };
}

function permeatingLightsOf(state: SkinnedActorLightSlotState, renderData: SkinnedActorRenderData, lightScene: WorldHardwareLightScene): PermeatingLightsOfRenderData["lights"] {
  if (state.permeating?.renderData !== renderData || state.permeating.lightScene !== lightScene) {
    state.permeating = { renderData, lightScene, lights: permeatingLightsByLeaf(lightScene, renderData.leaves) };
  }
  return state.permeating.lights;
}

function slotGapsOf(state: SkinnedActorLightSlotState, lightScene: WorldHardwareLightScene, leafSet: DynamicLightLeafSet): readonly string[] {
  if (state.slotGaps?.lightScene !== lightScene || state.slotGaps.leafSet !== leafSet) {
    state.slotGaps = { lightScene, leafSet, gaps: [...hardwareLightSceneSeedGaps(lightScene), ...dynamicLeafSetGaps(leafSet)] };
  }
  return state.slotGaps.gaps;
}

function committedRecord(light: ScoredWorldHardwareLight, world: SkinnedActorLightWorld, receiverSphere: NativePlane): RebuildFieldResult<CommittedSkinningLightSlot> {
  if (light.effect === sunLightEffect) {
    if (isUnmovableSunLight(light)) return { status: "unresolved", reason: skinnedActorLightSlotReasons.sunNotMovableSun };
    const sun = world.sunSource();
    if (sun.status !== "resolved") return sun;
    return { status: "resolved", value: fillDirect3dDirectionalLightRecord(sun.value, worldLightColourType.value, overbrightLighting.value) };
  }
  const colour = world.colourOf(light);
  if (colour.status !== "resolved") return colour;
  const fill = fillDirect3dLightRecord({ ...light, colour: colour.value }, worldLightColourType.value, overbrightLighting.value, receiverSphere);
  return { status: "resolved", value: fill.status === "filled" ? fill.record : null };
}

export function skinnedActorLightSlots(state: SkinnedActorLightSlotState, profile: SkinnedActorLightingProfile, renderData: SkinnedActorRenderData,
  pose: SkinnedActorPose, world: SkinnedActorLightWorld, viewportSeconds: number): RebuildFieldResult<SkinnedActorLightSlots> {
  const scene = world.lightScene;
  const staticLights = permeatingLightsOf(state, renderData, scene);
  if (staticLights.status !== "resolved") return staticLights;
  const receiverSphere = rootShiftedReceiverSphere(renderData.sphere, pose.rootBoneOrigin, pose.location);
  const reach = world.dynamicLeafReach();
  const candidates = scoredHardwareReceiverLights(scene, { sphere: receiverSphere, leaves: renderData.leaves, specialLit: profile.specialLit,
    useDynamicLights: profile.useDynamicLights, staticPassSkipped: false, sunLightAdmitted: renderData.sunAffect }, profile,
  { staticLights: staticLights.value, dynamicLeafReached: leaf => reach.reached(leaf) });
  retainLiveHardwareLights(state.cache, cached => {
    const current = scene.lights.get(cached.exportIndex);
    return current?.status === "resolved" && current.value.actor === cached.actor ? scoreHardwareReceiverLight(current.value, receiverSphere, profile) : null;
  });
  refreshHardwareLightCache(state.cache, candidates, viewportSeconds);
  const selected = selectCachedHardwareLights(state.cache, profile.maxLights).map(light => ({ ...light, kind: lightActorKind.value }));
  state.committedSlots.fill(null);
  state.slotLights.fill(null);
  for (const submission of direct3dAcceptedSubmissions(skinnedActorLightSubmissions(selected, profile.maxLights, unboundPawnLights))) {
    const light = submission.light;
    const record = committedRecord(light, world, receiverSphere);
    if (record.status !== "resolved") return record;
    state.committedSlots[submission.slot] = record.value;
    state.slotLights[submission.slot] = light.actor.object;
  }
  return { status: "resolved", value: { receiverSphere, committedSlots: state.committedSlots, slotLights: state.slotLights,
    gaps: slotGapsOf(state, scene, reach.leafSet) } };
}
