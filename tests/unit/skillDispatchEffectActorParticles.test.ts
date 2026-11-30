import { describe, expect, it } from "vitest";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import type { LoadedEffectComponent } from "../../src/effects/loadEffectComponent";
import type { EmitterActorPlayback } from "../../src/effects/particles/render/emitterActorPlayback";
import { skillEffectActorObjectOf, spawnSkillDispatchEffectActor } from "../../src/effects/skillDispatchEffectActor";

function playbackWithOneMesh(scene: Scene, liveParticlesPerAdvance: readonly number[]) {
  const mesh = new Mesh("particle mesh", scene), root = new TransformNode("playback root", scene);
  let advances = 0;
  const playback = { root, components: [{ meshes: [mesh] } as unknown as LoadedEffectComponent], playing: true,
    start: () => undefined, stop: () => undefined, advance: () => { advances += 1; }, catchUp: () => undefined, setPins: () => undefined,
    applyNative: () => ({ changedEmitters: [] }), liveParticles: () => liveParticlesPerAdvance[advances] ?? 0, bounds: () => null,
    inspect: () => { throw new Error("the particle counters read no inspection"); }, dispose: () => { mesh.dispose(); root.dispose(); } };
  return { mesh, playback: playback as unknown as EmitterActorPlayback };
}

describe("skill dispatch effect actor particles", () => {
  it("keeps the peak live particles and counts each rendered frame of its meshes once", () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    new FreeCamera("particle camera", Vector3.Zero(), scene);
    const actor = spawnSkillDispatchEffectActor({ actorObject: "lineageeffect.p_u004_a", stage: "shot", spawnLocation: { x: 0, y: 0, z: 0 },
      spawnRotation: { pitch: 0, yaw: 0, roll: 0 }, attachment: null, placedPose: { position: Vector3.Zero(), rotation: Quaternion.Identity() },
      lifeSpan: null, adjustLife: null, elapsedSeconds: 0, gaps: [] });
    const { mesh, playback } = playbackWithOneMesh(scene, [3, 7, 2]);
    mesh.parent = playback.root;
    expect(skillEffectActorObjectOf(mesh)).toBeNull();
    actor.attachPlayback(playback);
    actor.update(1 / 60);
    actor.update(1 / 60);
    mesh.onBeforeRenderObservable.notifyObservers(mesh);
    mesh.onBeforeRenderObservable.notifyObservers(mesh);
    scene.render();
    mesh.onBeforeRenderObservable.notifyObservers(mesh);
    expect(actor.inspection().particles).toEqual({ peakLiveParticles: 7, drawnFrames: 2 });
    expect(skillEffectActorObjectOf(mesh)).toBe("lineageeffect.p_u004_a");
    actor.destroy("presentation-released");
    scene.dispose();
    engine.dispose();
  });
});
