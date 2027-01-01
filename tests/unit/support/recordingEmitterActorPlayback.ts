import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Scene } from "@babylonjs/core/scene";
import type { LoadedEffectComponent } from "../../../src/effects/loadEffectComponent";
import type { EmitterActorPlayback } from "../../../src/effects/particles/render/emitterActorPlayback";
import { createEmitterDrawFrames } from "../../../src/effects/particles/render/emitterDrawFrames";
import type { EmitterActorPose } from "../../../src/effects/particles/sim/particleState";
import type { SourcePosition } from "../../../src/world/sourceFrame";

export function recordingEmitterActorPlayback(scene: Scene, liveParticlesPerAdvance: readonly number[]) {
  const frames = createEmitterDrawFrames(scene, "playback frames");
  const worldMesh = new Mesh("world-stored particle mesh", scene), actorMesh = new Mesh("relative particle mesh", scene);
  worldMesh.parent = frames.worldFrame; actorMesh.parent = frames.actorLocationFrame;
  const placedPoses: EmitterActorPose[] = [], playbackCalls: string[] = [], locationsAtAdvance: SourcePosition[] = [];
  let advances = 0, actorLocation: SourcePosition | null = null;
  const playback = { root: frames.worldFrame, components: [{ meshes: [worldMesh, actorMesh] } as unknown as LoadedEffectComponent], playing: true,
    place: (pose: EmitterActorPose) => {
      actorLocation = { ...pose.location };
      placedPoses.push({ location: actorLocation, rotation: pose.rotation }); playbackCalls.push("place");
    },
    moveTo: (location: SourcePosition) => { actorLocation = { ...location }; playbackCalls.push(`moveTo ${location.x} ${location.y} ${location.z}`); },
    start: () => undefined, stop: () => undefined,
    advance: () => { advances += 1; playbackCalls.push("advance"); if (actorLocation !== null) locationsAtAdvance.push(actorLocation); },
    draw: () => { playbackCalls.push("draw"); }, hide: () => { playbackCalls.push("hide"); }, setPins: () => undefined,
    applyNative: () => ({ changedEmitters: [] }), liveParticles: () => liveParticlesPerAdvance[advances] ?? 0, bounds: () => null,
    inspect: () => { throw new Error("the recording playback keeps no inspection"); }, dispose: () => { frames.worldFrame.dispose(); } };
  return { worldMesh, actorMesh, placedPoses, playbackCalls, locationsAtAdvance, playback: playback as unknown as EmitterActorPlayback };
}
