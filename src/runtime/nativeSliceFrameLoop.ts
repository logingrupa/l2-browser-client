import type { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import type { Scene } from "@babylonjs/core/scene";
import type { EntityRegistry } from "../entities/EntityRegistry";
import { isSceneSuspended } from "../engine/renderSuspension";
import type { WorldInterface } from "../ui/WorldInterface";
import type { NativeSliceAdapter } from "../world/NativeSliceAdapter";
import type { NativeSliceEffects } from "./createNativeSliceEffects";
import { frameSecondsCap } from "./frameSecondsCap";
import type { NativeSliceAudio } from "./loadNativeSliceAudio";
import type { NativeSliceFlames } from "./loadNativeSliceWorld";
import type { NativeSliceCameraRig } from "./nativeSliceCameraRig";
import type { SkillCastWiring } from "./skillCastWiring";
import type { WorldMovement } from "./worldMovementWiring";

interface FrameUpdated { update(): void }

export interface NativeSliceFrameLoopInputs {
  readonly scene: Scene;
  readonly camera: ArcRotateCamera;
  readonly adapter: Pick<NativeSliceAdapter, "isPaused">;
  readonly audio: NativeSliceAudio;
  readonly movement: Pick<WorldMovement, "advance">;
  readonly doors: { update(seconds: number): void } | undefined;
  readonly skillCasts: Pick<SkillCastWiring, "animation" | "update">;
  readonly registry: Pick<EntityRegistry, "update">;
  readonly spawnedActorSounds: FrameUpdated;
  readonly effects: Pick<NativeSliceEffects, "effectComponents" | "initEffect">;
  readonly cameraRig: Pick<NativeSliceCameraRig, "updateEffectCamera" | "updateFollowCamera">;
  readonly listener: () => [number, number, number] | null;
  readonly materialOverrides: FrameUpdated;
  readonly flames: Pick<NativeSliceFlames, "presentation" | "clock" | "update">;
  readonly failFlames: (error: unknown) => void;
  readonly ui: Pick<WorldInterface, "update">;
  readonly nativeSliceSheet: FrameUpdated;
}

export function runNativeSliceFrameLoop(inputs: NativeSliceFrameLoopInputs): () => void {
  const { scene, camera, adapter, audio: { mixer: audio, worldAudio }, movement, doors, skillCasts, registry, flames } = inputs;
  const observer = scene.onBeforeRenderObservable.add(() => {
    if (isSceneSuspended(scene)) { audio.setPaused(true); return; }
    const uncappedFrameSeconds = scene.getEngine().getDeltaTime() / 1000;
    const cappedFrameSeconds = Math.min(uncappedFrameSeconds, frameSecondsCap);
    audio.setPaused(adapter.isPaused);
    if (!adapter.isPaused) movement.advance(uncappedFrameSeconds);
    doors?.update(cappedFrameSeconds);
    const animationClockSeconds = skillCasts.animation.clockStep(adapter.isPaused ? 0 : cappedFrameSeconds);
    registry.update(animationClockSeconds);
    skillCasts.update(animationClockSeconds);
    inputs.spawnedActorSounds.update();
    inputs.effects.effectComponents?.update();
    inputs.effects.initEffect?.update();
    inputs.cameraRig.updateEffectCamera();
    const ear = inputs.listener();
    if (ear) {
      const headingX = camera.target.x - camera.globalPosition.x, headingZ = camera.target.z - camera.globalPosition.z;
      audio.setListener(ear, headingX * headingX + headingZ * headingZ > 1e-8 ? [headingX, 0, headingZ] : undefined);
      worldAudio.ambience?.update(ear); worldAudio.music?.update(ear);
    }
    inputs.materialOverrides.update();
    inputs.cameraRig.updateFollowCamera();
    if (flames.presentation && flames.clock) {
      try { flames.update(flames.clock.advance(uncappedFrameSeconds, adapter.isPaused)); }
      catch (error) { inputs.failFlames(error); }
    }
    inputs.ui.update(cappedFrameSeconds, scene.getEngine().getFps());
    inputs.nativeSliceSheet.update();
  });
  return () => { scene.onBeforeRenderObservable.remove(observer); };
}
