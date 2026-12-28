import type { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Scene } from "@babylonjs/core/scene";
import { createEffectInspectionCamera } from "../effects/nativeEffectInspectionCamera";
import { isNativeFlamePlacement } from "../scene/world/nativeTileFlamePlan";
import type { NativeSliceCameraControls } from "./attachNativeSliceWorldSheet";
import type { NativeSliceEffects } from "./createNativeSliceEffects";
import type { NativeSliceWorld } from "./loadNativeSliceWorld";
import { applyNativeSliceCameraPose, assertNativeSliceCameraPoseWithinLimits, type NativeSliceCameraPose } from "./nativeSliceCameraPose";

const followTargetOffsetFromLocalPlayer = new Vector3(.6, .35, 0);

export interface NativeSliceCameraRig extends NativeSliceCameraControls {
  setCameraPose(pose: NativeSliceCameraPose): void;
  focusEffectCamera(): void;
  attachEffectInspectionCamera(effects: Pick<NativeSliceEffects, "effectComponents" | "initEffect">): void;
  updateEffectCamera(): void;
  updateFollowCamera(): void;
}

export interface NativeSliceCameraRigInputs {
  readonly scene: Scene;
  readonly camera: ArcRotateCamera;
  readonly world: Pick<NativeSliceWorld, "section" | "origin" | "flames">;
  readonly localPlayerPosition: () => Vector3 | null;
  readonly constrainFollowCamera: () => void;
  readonly addRelease: (release: () => void) => void;
}

type PlacementMetadata = { readonly id: string; readonly modelId: string; readonly sourceMesh: string };

function isFlamePlacementMetadata(placement: unknown): placement is PlacementMetadata {
  if (typeof placement !== "object" || placement === null) return false;
  const { id, modelId, sourceMesh } = placement as { readonly id?: unknown; readonly modelId?: unknown; readonly sourceMesh?: unknown };
  return typeof id === "string" && (typeof modelId === "string" || typeof sourceMesh === "string")
    && isNativeFlamePlacement({ modelId: typeof modelId === "string" ? modelId : "", sourceMesh: typeof sourceMesh === "string" ? sourceMesh : "" });
}

export function createNativeSliceCameraRig(inputs: NativeSliceCameraRigInputs): NativeSliceCameraRig {
  const { scene, camera, world: { section, origin, flames } } = inputs;
  const authoredCamera = { target: camera.target.clone(), radius: camera.radius, minZ: camera.minZ, maxZ: camera.maxZ,
    upperRadiusLimit: camera.upperRadiusLimit };
  let effectCamera: ReturnType<typeof createEffectInspectionCamera> | undefined;
  let followFighter = true;
  const follow = () => {
    effectCamera?.release();
    followFighter = true;
    camera.setTarget((inputs.localPlayerPosition() ?? origin).add(followTargetOffsetFromLocalPlayer), false, false, true);
    if (section) camera.radius = authoredCamera.radius;
  };
  const frameWorld = () => {
    if (!section) return;
    effectCamera?.release();
    followFighter = false;
    camera.setTarget(section.minimum.add(section.maximum).scale(.5), false, false, true);
    camera.radius = Math.max(12, section.maximum.subtract(section.minimum).length() * .85);
  };
  const declaredFlamePlacementIds = (): readonly string[] => section?.tileFlames?.declaredPlacementIds()
    ?? section?.manifest.placements?.filter(isNativeFlamePlacement).map(placement => placement.id)
    ?? [];
  const visibleFlamePlacementIds = (): readonly string[] => scene.transformNodes
    .map(node => node.metadata?.nativePlacement)
    .filter(isFlamePlacementMetadata)
    .map(placement => placement.id);
  const frameFlame = (placementId: string) => {
    const activeIds = flames.presentation?.inspect().placements?.map(entry => entry.placementId) ?? [];
    if (!declaredFlamePlacementIds().includes(placementId) && !activeIds.includes(placementId)) throw new Error("Unknown flame placement.");
    const root = scene.transformNodes.find(node => node.metadata?.nativePlacement?.id === placementId);
    if (!root) throw new Error("Flame placement is unavailable.");
    const bounds = root.getHierarchyBoundingVectors(true);
    effectCamera?.release();
    followFighter = false;
    camera.setTarget(bounds.min.add(bounds.max).scale(.5), false, false, true);
    camera.radius = Math.max(1, bounds.max.subtract(bounds.min).length() * 1.7);
  };
  const setCameraPose = (pose: NativeSliceCameraPose) => {
    assertNativeSliceCameraPoseWithinLimits(camera, pose);
    effectCamera?.release();
    followFighter = false;
    applyNativeSliceCameraPose(camera, pose);
  };
  if (section) {
    camera.upperRadiusLimit = Math.max(60, section.maximum.subtract(section.minimum).length() * 2);
    follow();
    inputs.addRelease(() => {
      camera.setTarget(authoredCamera.target, false, false, true); camera.radius = authoredCamera.radius;
      camera.minZ = authoredCamera.minZ; camera.maxZ = authoredCamera.maxZ; camera.upperRadiusLimit = authoredCamera.upperRadiusLimit;
    });
  }
  return {
    follow, frameWorld, frameFlame, setCameraPose, flamePlacementIds: declaredFlamePlacementIds(), visibleFlamePlacementIds,
    isFollowingFighter: () => followFighter,
    focusEffectCamera: () => effectCamera?.focus(),
    attachEffectInspectionCamera({ effectComponents, initEffect }) {
      if (!effectComponents) return;
      let priorFollow = followFighter;
      effectCamera = createEffectInspectionCamera(camera, { bounds: () => initEffect?.bounds() ?? effectComponents.bounds() ?? null }, active => {
        if (active) { priorFollow = followFighter; followFighter = false; }
        else followFighter = priorFollow;
      });
      inputs.addRelease(() => effectCamera?.dispose());
    },
    updateEffectCamera: () => effectCamera?.update(),
    updateFollowCamera() {
      const localPlayerPosition = inputs.localPlayerPosition();
      if (!section || !followFighter || !localPlayerPosition) return;
      camera.setTarget(localPlayerPosition.add(followTargetOffsetFromLocalPlayer), false, false, true);
      inputs.constrainFollowCamera();
    },
  };
}
