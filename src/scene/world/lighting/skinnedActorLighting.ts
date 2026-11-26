import { fixedFunctionActorNormalizeNormalsGap } from "../../../environment/model/fixedFunctionActorLighting";
import type { RgbaBytes } from "../../../environment/model/nativeColourBytes";
import type { ActorAmbientResult } from "../../../environment/model/nativeEnvironmentColours";
import { skinnedActorAmbient, type SkinnedActorAmbientBranch } from "../../../environment/model/skinnedActorAmbient";
import { SKINNED_ACTOR_LIGHTING_CONSTANTS } from "../../../environment/model/skinnedActorLightingConstants";
import type { CommittedSkinningLightSlot } from "../../../environment/model/skinningVertexShaderRegisters";
import type { NativePlane } from "../../../environment/model/nativePlane";
import type { ZoneAmbients } from "./decodeStaticMeshActorAmbients";
import { createSkinnedActorLightSlotState, skinnedActorLightSlots, type SkinnedActorLightWorld, type SkinnedActorPose } from "./skinnedActorLightSlots";
import type { SkinnedActorLightingProfile } from "./skinnedActorLightingProfile";
import { skinnedActorRenderData, type SkinnedActorRenderData } from "./skinnedActorRenderData";
import type { TilePartitionNodes } from "./tileLightingVisibility";

export interface SkinnedActorLightingWorld extends SkinnedActorLightWorld {
  readonly tileId: string;
  readonly nodes: TilePartitionNodes;
  readonly zoneAmbients: ZoneAmbients;
}

export interface SkinnedActorLightingFrame {
  readonly viewportSeconds: number;
  readonly levelSeconds: number;
  readonly hourlyActorAmbient: ActorAmbientResult;
}

export type SkinnedActorFrameLighting =
  | { readonly status: "lit"; readonly tileId: string; readonly ambient: RgbaBytes; readonly ambientBranch: SkinnedActorAmbientBranch; readonly receiverSphere: NativePlane;
      readonly committedSlots: readonly CommittedSkinningLightSlot[]; readonly slotLights: readonly (string | null)[]; readonly gaps: readonly string[] }
  | { readonly status: "unresolved"; readonly reason: string };

type SkinnedActorLightingRoute =
  | { readonly kind: "lit" }
  | { readonly kind: "native-unlit"; readonly gaps: readonly string[] }
  | { readonly kind: "unresolved"; readonly reason: string };

interface SkinnedActorLighting {
  frame(world: SkinnedActorLightingWorld, frame: SkinnedActorLightingFrame, pose: SkinnedActorPose): SkinnedActorFrameLighting;
}

export const skinnedActorLightingGaps = {
  pawnLights: "actor-pawn-lights-unported",
  emitterLights: "actor-emitter-lights-unported",
  movingSunVisibility: "actor-moving-sun-visibility-unported",
  registerDrawOrder: "actor-skinned-register-draw-order-unverified",
  skinNormalSource: "actor-skin-normal-source-unconverted",
  renderDataRevision: "actor-render-data-revision-unported",
  viewportLightingOnly: "actor-viewport-lighting-only-uncaptured",
  rigidNormalizeNormals: fixedFunctionActorNormalizeNormalsGap,
  rigidVertexDeclaration: "actor-rigid-vertex-declaration-uncaptured",
  rigidStageState: "actor-rigid-stage-state-uncaptured",
  shadowBitmapDraws: "actor-shadow-bitmap-draws-unported",
} as const;

export const skinnedActorLightingReasons = {
  lightingFromBase: "actor-attachment-lighting-base-unported",
  cpuSkinningRoute: "actor-cpu-skinning-route-unported",
} as const;

const litActorGaps = [skinnedActorLightingGaps.pawnLights, skinnedActorLightingGaps.emitterLights, skinnedActorLightingGaps.movingSunVisibility,
  skinnedActorLightingGaps.registerDrawOrder, skinnedActorLightingGaps.skinNormalSource, skinnedActorLightingGaps.renderDataRevision,
  skinnedActorLightingGaps.viewportLightingOnly, skinnedActorLightingGaps.rigidNormalizeNormals, skinnedActorLightingGaps.rigidVertexDeclaration,
  skinnedActorLightingGaps.rigidStageState, skinnedActorLightingGaps.shadowBitmapDraws] as const;
const nativeUnlitGaps = [skinnedActorLightingGaps.pawnLights] as const;
const { rootViewportLit } = SKINNED_ACTOR_LIGHTING_CONSTANTS;

export function skinnedActorLightingRoute(profile: SkinnedActorLightingProfile, gpuAnimation: number): SkinnedActorLightingRoute {
  if (gpuAnimation === 0) return { kind: "unresolved", reason: skinnedActorLightingReasons.cpuSkinningRoute };
  if (profile.useLightingFromBase) return { kind: "unresolved", reason: skinnedActorLightingReasons.lightingFromBase };
  if (profile.unlit || !rootViewportLit.value) return { kind: "native-unlit", gaps: nativeUnlitGaps };
  return { kind: "lit" };
}

export function createSkinnedActorLighting(profile: SkinnedActorLightingProfile): SkinnedActorLighting {
  const slotState = createSkinnedActorLightSlotState();
  let renderData: SkinnedActorRenderData | null = null, renderDataTileId: string | null = null;
  let slotGaps: readonly string[] | null = null, frameGaps: readonly string[] = litActorGaps;
  return {
    frame(world, frame, pose) {
      const previous = renderDataTileId === world.tileId ? renderData : null;
      const refreshed = skinnedActorRenderData(previous, profile.skeletalBounds(), world.nodes, world.zoneAmbients, profile.ambientGlow, frame.levelSeconds);
      if (refreshed.status !== "resolved") return refreshed;
      renderData = refreshed.value; renderDataTileId = world.tileId;
      const ambient = skinnedActorAmbient(renderData.sunAffect, frame.hourlyActorAmbient, renderData.cachedAmbient);
      if (ambient.status !== "resolved") return ambient;
      const slots = skinnedActorLightSlots(slotState, profile, renderData, pose, world, frame.viewportSeconds);
      if (slots.status !== "resolved") return slots;
      if (slots.value.gaps !== slotGaps) { slotGaps = slots.value.gaps; frameGaps = [...litActorGaps, ...slotGaps]; }
      return { status: "lit", tileId: world.tileId, ambient: ambient.colour, ambientBranch: ambient.branch, receiverSphere: slots.value.receiverSphere,
        committedSlots: slots.value.committedSlots, slotLights: slots.value.slotLights, gaps: frameGaps };
    },
  };
}
