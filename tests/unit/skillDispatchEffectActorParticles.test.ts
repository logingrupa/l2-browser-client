import { describe, expect, it } from "vitest";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import { skillEffectActorObjectOf, spawnSkillDispatchEffectActor } from "../../src/effects/skillDispatchEffectActor";
import { sourcePlacementPose, type SkillEffectActorPose } from "../../src/effects/skillEffectActorPoses";
import { recordingEmitterActorPlayback } from "./support/recordingEmitterActorPlayback";

describe("skill dispatch effect actor particles", () => {
  it("keeps the peak live particles, counts each rendered frame once and names both draw frames after the actor", () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    new FreeCamera("particle camera", Vector3.Zero(), scene);
    const actor = spawnSkillDispatchEffectActor({ actorObject: "lineageeffect.p_u004_a", stage: "shot", spawnLocation: { x: 0, y: 0, z: 0 },
      spawnRotation: { pitch: 0, yaw: 0, roll: 0 }, attachment: null, placedPose: sourcePlacementPose({ x: 0, y: 0, z: 0 }, { pitch: 0, yaw: 0, roll: 0 }), trail: null,
      lifeSpan: null, adjustLife: null, elapsedSeconds: 0, gaps: [] });
    const { worldMesh, actorMesh, playback } = recordingEmitterActorPlayback(scene, [3, 7, 2]);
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

  it("places a relative trailer with the followed owner pose before the emitter update of each tick and never moves its world frame (RW-22 q1 3c1a05e3 AEmitter::Tick: physics first; Draw: identity for systems 0, 2, 3, 4)", () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    const trailPoses = [sourcePlacementPose({ x: 10876, y: 94914, z: -3454 }, { pitch: 0, yaw: 127, roll: 0 }),
      sourcePlacementPose({ x: 11001, y: 94914, z: -3426 }, { pitch: 0, yaw: 1374, roll: 0 })];
    let trailPose: SkillEffectActorPose = trailPoses[0]!;
    const actor = spawnSkillDispatchEffectActor({ actorObject: "lineageeffect.el_ice_bolt_ta", stage: "shot", spawnLocation: { x: 10876, y: 94914, z: -3454 },
      spawnRotation: { pitch: 0, yaw: 127, roll: 0 }, attachment: null, placedPose: trailPoses[0]!, trail: { pose: () => trailPose, turnsWithOwner: true },
      lifeSpan: null, adjustLife: null, elapsedSeconds: 0, gaps: [] });
    const { placedPoses, playbackCalls, playback } = recordingEmitterActorPlayback(scene, [5, 5, 5]);
    actor.attachPlayback(playback);
    trailPose = trailPoses[1]!;
    actor.update(1 / 60);
    expect(placedPoses).toEqual([{ location: { x: 10876, y: 94914, z: -3454 }, rotation: { pitch: 0, yaw: 127, roll: 0 } },
      { location: { x: 11001, y: 94914, z: -3426 }, rotation: { pitch: 0, yaw: 1374, roll: 0 } }]);
    expect(playbackCalls).toEqual(["place", "place", "advance", "draw"]);
    expect(playback.root.computeWorldMatrix(true).isIdentity()).toBe(true);
    actor.destroy("presentation-released");
    scene.dispose();
    engine.dispose();
  });

  it("moves a pre-pivot trailer to the owner before the emitter update and keeps its rotation, so RotPerSecond turns add up as el_ice_bolt_ca did (RW-11 q4, RW-22 replay-ice-bolt-cast-caster-moves)", () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    const spawnPose = sourcePlacementPose({ x: 10716, y: 94914, z: -3454 }, { pitch: 0, yaw: 0, roll: 0 });
    let trailPose: SkillEffectActorPose = spawnPose;
    const actor = spawnSkillDispatchEffectActor({ actorObject: "lineageeffect.el_ice_bolt_ca", stage: "init", spawnLocation: { x: 10716, y: 94914, z: -3454 },
      spawnRotation: { pitch: 0, yaw: 0, roll: 0 }, attachment: null, placedPose: spawnPose, trail: { pose: () => trailPose, turnsWithOwner: false },
      lifeSpan: null, adjustLife: null, elapsedSeconds: 0, gaps: [] });
    const { placedPoses, playbackCalls, playback } = recordingEmitterActorPlayback(scene, [5, 5, 5]);
    actor.attachPlayback(playback);
    trailPose = sourcePlacementPose({ x: 10716, y: 94915, z: -3454 }, { pitch: 0, yaw: 0, roll: 0 });
    actor.update(1 / 60);
    expect(placedPoses).toEqual([{ location: { x: 10716, y: 94914, z: -3454 }, rotation: { pitch: 0, yaw: 0, roll: 0 } }]);
    expect(playbackCalls).toEqual(["place", "moveTo 10716 94915 -3454", "advance", "draw"]);
    actor.destroy("presentation-released");
    scene.dispose();
    engine.dispose();
  });
});
