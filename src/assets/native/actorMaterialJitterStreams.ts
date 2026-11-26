import type { Scene } from "@babylonjs/core/scene";
import { createMaterialJitterStream } from "../../materials/ue2/babylon/material";
import type { RandomStream } from "../../shared/random";
import { drawNativeSessionSeed } from "./nativeSessionSeed";

interface SceneActorMaterialJitterStreams {
  readonly sessionSeed: number;
  readonly streamsByProgramMaterialId: Map<string, RandomStream>;
}

const jitterStreamsByScene = new WeakMap<Scene, SceneActorMaterialJitterStreams>();

function sceneJitterStreams(scene: Scene): SceneActorMaterialJitterStreams {
  const existing = jitterStreamsByScene.get(scene);
  if (existing !== undefined) return existing;
  const created: SceneActorMaterialJitterStreams = { sessionSeed: drawNativeSessionSeed(), streamsByProgramMaterialId: new Map() };
  jitterStreamsByScene.set(scene, created);
  return created;
}

export function sharedActorMaterialJitterStream(scene: Scene, programMaterialId: string): RandomStream {
  const shared = sceneJitterStreams(scene);
  const existing = shared.streamsByProgramMaterialId.get(programMaterialId);
  if (existing !== undefined) return existing;
  const created = createMaterialJitterStream(shared.sessionSeed, programMaterialId);
  shared.streamsByProgramMaterialId.set(programMaterialId, created);
  return created;
}
