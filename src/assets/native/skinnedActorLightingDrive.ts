import type { Scene } from "@babylonjs/core/scene";
import { SKINNED_ACTOR_LIGHTING_CONSTANTS } from "../../environment/model/skinnedActorLightingConstants";
import type { FixedFunctionActorLights } from "../../environment/model/fixedFunctionActorLighting";
import { createSkinningVertexShaderRegisters } from "../../environment/model/skinningVertexShaderRegisters";
import { sceneSkinnedActorLightingFor } from "../../scene/world/lighting/sceneSkinnedActorLighting";
import { createSkinnedActorLighting, skinnedActorLightingRoute, type SkinnedActorFrameLighting } from "../../scene/world/lighting/skinnedActorLighting";
import type { SkinnedActorPose } from "../../scene/world/lighting/skinnedActorLightSlots";
import type { SkinnedActorLightingProfile, SkinnedActorLightingProfileResult } from "../../scene/world/lighting/skinnedActorLightingProfile";
import type { SkeletalSlotLighting } from "./nativeSkeletalMaterials";

export const actorSkinnedLightingUnportedReason = "actor-skinned-lighting-unported";

export const skinnedActorLightingDriveReasons = {
  sceneServiceAbsent: "actor-lighting-scene-service-unprovided",
  rootBoneAbsent: "actor-lighting-root-bone-absent",
  notYetRendered: "actor-lighting-not-yet-rendered",
} as const;

type SkinnedActorLightingInspection =
  | { readonly status: "unported"; readonly reason: typeof actorSkinnedLightingUnportedReason; readonly gaps: readonly string[];
      readonly unstagedFields: readonly string[] }
  | { readonly status: "native-unlit"; readonly gaps: readonly string[] }
  | SkinnedActorFrameLighting;

export interface SkinnedActorLightingDrive {
  readonly slotLighting: SkeletalSlotLighting;
  inspection(): SkinnedActorLightingInspection;
}

const unlitSlots: SkeletalSlotLighting = { kind: "unlit" };
const unresolvedRegisters = createSkinningVertexShaderRegisters();
const unresolvedFixedFunctionLights: FixedFunctionActorLights = {
  committedSlots: Array.from({ length: SKINNED_ACTOR_LIGHTING_CONSTANTS.direct3dSlotCount.value }, () => null), ambient: [0, 0, 0, 0] };

function unportedDrive(gaps: readonly string[], unstagedFields: readonly string[]): SkinnedActorLightingDrive {
  const inspection: SkinnedActorLightingInspection = { status: "unported", reason: actorSkinnedLightingUnportedReason, gaps, unstagedFields };
  return { slotLighting: unlitSlots, inspection: () => inspection };
}

function litDrive(scene: Scene, profile: SkinnedActorLightingProfile, poseOf: () => SkinnedActorPose | null): SkinnedActorLightingDrive {
  const service = sceneSkinnedActorLightingFor(scene);
  if (service === null) return unportedDrive([skinnedActorLightingDriveReasons.sceneServiceAbsent], []);
  const lighting = createSkinnedActorLighting(profile);
  const drawnRegisters = createSkinningVertexShaderRegisters();
  let renderId = -1;
  let latest: SkinnedActorFrameLighting = { status: "unresolved", reason: skinnedActorLightingDriveReasons.notYetRendered };
  let fixedFunctionLights = unresolvedFixedFunctionLights;
  const lightThisRender = (): SkinnedActorFrameLighting => {
    const choice = service.world();
    if (choice.status !== "resolved") return choice;
    const pose = poseOf();
    if (pose === null) return { status: "unresolved", reason: skinnedActorLightingDriveReasons.rootBoneAbsent };
    return lighting.frame(choice.world, service.frame(renderId), pose);
  };
  const refreshThisRender = () => {
    if (scene.getRenderId() === renderId) return;
    renderId = scene.getRenderId();
    latest = lightThisRender();
    if (latest.status === "lit") service.upload(latest, drawnRegisters);
    fixedFunctionLights = latest.status === "lit" ? { committedSlots: latest.committedSlots, ambient: latest.ambient } : unresolvedFixedFunctionLights;
  };
  return {
    slotLighting: { kind: "actor-lit",
      renderedRegisters() {
        refreshThisRender();
        return latest.status === "lit" ? drawnRegisters : unresolvedRegisters;
      },
      renderedFixedFunctionLights() {
        refreshThisRender();
        return fixedFunctionLights;
      } },
    inspection: () => latest,
  };
}

export function createSkinnedActorLightingDrive(scene: Scene, profileResult: SkinnedActorLightingProfileResult, poseOf: () => SkinnedActorPose | null):
  SkinnedActorLightingDrive {
  if (profileResult.status !== "resolved") return unportedDrive([profileResult.reason], profileResult.fields);
  const route = skinnedActorLightingRoute(profileResult.profile, SKINNED_ACTOR_LIGHTING_CONSTANTS.stockGpuAnimation.value);
  if (route.kind === "native-unlit") return { slotLighting: unlitSlots, inspection: () => ({ status: "native-unlit", gaps: route.gaps }) };
  if (route.kind === "unresolved") return unportedDrive([route.reason], []);
  return litDrive(scene, profileResult.profile, poseOf);
}
