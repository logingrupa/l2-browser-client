import type { Scene } from "@babylonjs/core/scene";
import type { ReadRealSeconds } from "../../../environment/model/nativeTimeClock";
import {
  copySkinningVertexShaderRegisters, createSkinningVertexShaderRegisters, uploadSkinningLightRegisters, type SkinningVertexShaderRegisters,
} from "../../../environment/model/skinningVertexShaderRegisters";
import type { PresentationClock } from "../../../shared/presentationClock";
import { createSceneScopedContext } from "../../sceneScopedContext";
import type { RunningWorldTimeOfDay } from "../worldTimeOfDay";
import type { SkinnedActorFrameLighting, SkinnedActorLightingFrame, SkinnedActorLightingWorld } from "./skinnedActorLighting";

type SkinnedActorLightingWorldChoice =
  | { readonly status: "resolved"; readonly world: SkinnedActorLightingWorld }
  | { readonly status: "unresolved"; readonly reason: string };

export interface SceneSkinnedActorLighting {
  registerWorld(world: SkinnedActorLightingWorld): () => void;
  world(): SkinnedActorLightingWorldChoice;
  frame(): SkinnedActorLightingFrame;
  upload(lighting: Extract<SkinnedActorFrameLighting, { status: "lit" }>): SkinningVertexShaderRegisters;
}

export const sceneSkinnedActorLightingReasons = {
  noWorld: "actor-lighting-world-absent",
  seamlessLevels: "actor-lighting-level-seamless-unresolved",
} as const;

const sceneSkinnedActorLightingContexts = createSceneScopedContext<SceneSkinnedActorLighting>("scene skinned actor lighting");

export function createSceneSkinnedActorLighting(timeOfDay: RunningWorldTimeOfDay, levelClock: PresentationClock, readViewportSeconds: ReadRealSeconds):
  SceneSkinnedActorLighting {
  const worlds = new Set<SkinnedActorLightingWorld>();
  const registers = createSkinningVertexShaderRegisters();
  return {
    registerWorld(world) {
      worlds.add(world);
      return () => { worlds.delete(world); };
    },
    world() {
      if (worlds.size === 0) return { status: "unresolved", reason: sceneSkinnedActorLightingReasons.noWorld };
      if (worlds.size > 1) return { status: "unresolved", reason: sceneSkinnedActorLightingReasons.seamlessLevels };
      return { status: "resolved", world: [...worlds][0]! };
    },
    frame: () => ({ viewportSeconds: readViewportSeconds(), levelSeconds: levelClock.levelSeconds, hourlyActorAmbient: timeOfDay.hourlyEnvironmentLighting().actorAmbient }),
    upload(lighting) {
      uploadSkinningLightRegisters(registers, lighting.committedSlots, lighting.ambient);
      return copySkinningVertexShaderRegisters(registers);
    },
  };
}

export function provideSceneSkinnedActorLighting(scene: Scene, lighting: SceneSkinnedActorLighting): () => void {
  return sceneSkinnedActorLightingContexts.provide(scene, lighting);
}

export function sceneSkinnedActorLightingFor(scene: Scene): SceneSkinnedActorLighting | null {
  return sceneSkinnedActorLightingContexts.contextFor(scene);
}
