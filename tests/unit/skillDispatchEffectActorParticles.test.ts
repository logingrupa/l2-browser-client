import { describe, expect, it } from "vitest";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Scene } from "@babylonjs/core/scene";
import type { LoadedEffectComponent } from "../../src/effects/loadEffectComponent";
import type { EmitterActorPlayback } from "../../src/effects/particles/render/emitterActorPlayback";
import { createEmitterDrawFrames, type EmitterActorPose } from "../../src/effects/particles/render/emitterDrawFrames";
import { skillEffectActorObjectOf, spawnSkillDispatchEffectActor } from "../../src/effects/skillDispatchEffectActor";
import { sourcePlacementPose, type SkillEffectActorPose } from "../../src/effects/skillEffectActorPoses";

function playbackWithWorldAndActorMeshes(scene: Scene, liveParticlesPerAdvance: readonly number[]) {
  const frames = createEmitterDrawFrames(scene, "playback frames");
  const worldMesh = new Mesh("world-stored particle mesh", scene), actorMesh = new Mesh("relative particle mesh", scene);
  worldMesh.parent = frames.worldFrame; actorMesh.parent = frames.actorLocationFrame;
  const placedPoses: EmitterActorPose[] = [];
  let advances = 0;
  const playback = { root: frames.worldFrame, components: [{ meshes: [worldMesh, actorMesh] } as unknown as LoadedEffectComponent], playing: true,
    place: (pose: EmitterActorPose) => { placedPoses.push({ location: { ...pose.location }, rotation: pose.rotation }); },
    start: () => undefined, stop: () => undefined, advance: () => { advances += 1; }, setPins: () => undefined,
    applyNative: () => ({ changedEmitters: [] }), liveParticles: () => liveParticlesPerAdvance[advances] ?? 0, bounds: () => null,
    inspect: () => { throw new Error("the particle counters read no inspection"); }, dispose: () => { frames.worldFrame.dispose(); } };
  return { worldMesh, actorMesh, placedPoses, playback: playback as unknown as EmitterActorPlayback };
}

describe("skill dispatch effect actor particles", () => {
  it("keeps the peak live particles, counts each rendered frame once and names both draw frames after the actor", () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    new FreeCamera("particle camera", Vector3.Zero(), scene);
    const actor = spawnSkillDispatchEffectActor({ actorObject: "lineageeffect.p_u004_a", stage: "shot", spawnLocation: { x: 0, y: 0, z: 0 },
      spawnRotation: { pitch: 0, yaw: 0, roll: 0 }, attachment: null, placedPose: sourcePlacementPose({ x: 0, y: 0, z: 0 }, { pitch: 0, yaw: 0, roll: 0 }), trailPose: null,
      lifeSpan: null, adjustLife: null, elapsedSeconds: 0, gaps: [] });
    const { worldMesh, actorMesh, playback } = playbackWithWorldAndActorMeshes(scene, [3, 7, 2]);
    expect(skillEffectActorObjectOf(worldMesh)).toBeNull();
    actor.attachPlayback(playback);
    actor.update(1 / 60);
    actor.update(1 / 60);
    worldMesh.onBeforeRenderObservable.notifyObservers(worldMesh);
    actorMesh.onBeforeRenderObservable.notifyObservers(actorMesh);
    scene.render();
    worldMesh.onBeforeRenderObservable.notifyObservers(worldMesh);
    expect(actor.inspection().particles).toEqual({ peakLiveParticles: 7, drawnFrames: 2 });
    expect([skillEffectActorObjectOf(worldMesh), skillEffectActorObjectOf(actorMesh)]).toEqual(["lineageeffect.p_u004_a", "lineageeffect.p_u004_a"]);
    actor.destroy("presentation-released");
    scene.dispose();
    engine.dispose();
  });

  it("feeds the followed trail pose to the playback on attach and on each update and never moves its world frame (RW-22 q1 3c1a05e3 Draw: identity for systems 0, 2, 3, 4)", () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    const trailPoses = [sourcePlacementPose({ x: 10876, y: 94914, z: -3454 }, { pitch: 0, yaw: 127, roll: 0 }),
      sourcePlacementPose({ x: 11001, y: 94914, z: -3426 }, { pitch: 0, yaw: 1374, roll: 0 })];
    let trailPose: SkillEffectActorPose = trailPoses[0]!;
    const actor = spawnSkillDispatchEffectActor({ actorObject: "lineageeffect.el_ice_bolt_ta", stage: "shot", spawnLocation: { x: 10876, y: 94914, z: -3454 },
      spawnRotation: { pitch: 0, yaw: 127, roll: 0 }, attachment: null, placedPose: trailPoses[0]!, trailPose: () => trailPose,
      lifeSpan: null, adjustLife: null, elapsedSeconds: 0, gaps: [] });
    const { placedPoses, playback } = playbackWithWorldAndActorMeshes(scene, [5, 5, 5]);
    actor.attachPlayback(playback);
    trailPose = trailPoses[1]!;
    actor.update(1 / 60);
    expect(placedPoses).toEqual([{ location: { x: 10876, y: 94914, z: -3454 }, rotation: { pitch: 0, yaw: 127, roll: 0 } },
      { location: { x: 11001, y: 94914, z: -3426 }, rotation: { pitch: 0, yaw: 1374, roll: 0 } }]);
    expect(playback.root.computeWorldMatrix(true).isIdentity()).toBe(true);
    actor.destroy("presentation-released");
    scene.dispose();
    engine.dispose();
  });
});
