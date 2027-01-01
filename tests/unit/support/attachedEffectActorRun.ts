import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { spawnSkillDispatchEffectActor } from "../../../src/effects/skillDispatchEffectActor";
import type { SkillDispatchAttachFixture } from "../../../src/effects/skillDispatchPlacements";
import { sourcePlacementPose } from "../../../src/effects/skillEffectActorPoses";
import { sourcePositionToWorld, type SourcePosition } from "../../../src/world/sourceFrame";
import { recordingEmitterActorPlayback } from "./recordingEmitterActorPlayback";

type SourceTriple = readonly [number, number, number];

export interface CapturedAttachedTick {
  readonly dt: number;
  readonly actorAtDraw: { readonly location: SourceTriple } | null;
}

export interface AttachedActorRun {
  readonly locationsAtAdvance: readonly SourcePosition[];
  readonly placedLocations: readonly SourcePosition[];
  readonly playbackCalls: readonly string[];
  readonly inspection: ReturnType<ReturnType<typeof spawnSkillDispatchEffectActor>["inspection"]>;
  readonly release: () => void;
}

const attachedBoneName = "Bip01 Ponytail1Nub";
const attachFixture: SkillDispatchAttachFixture = { mesh: "unread-by-the-order-test", boneName: attachedBoneName, boneIndex: 0, noneFallbackBoneName: "unread-by-the-order-test" };

export function runAttachedActorAlongCapturedTicks(actorObject: string, ticks: readonly CapturedAttachedTick[],
  undrawnBoneLocation: (lastDrawn: SourceTriple) => SourceTriple): AttachedActorRun {
  const engine = new NullEngine(), scene = new Scene(engine);
  const bone = new TransformNode(`${attachedBoneName} anchor`, scene);
  let ownerLastDrawnFrameId: number | null = null, lastDrawnBone = ticks[0]!.actorAtDraw!.location;
  const putBoneAt = ([x, y, z]: SourceTriple) => { const world = sourcePositionToWorld({ x, y, z }); bone.position.set(world.x, world.y, world.z); };
  putBoneAt(lastDrawnBone);
  const actor = spawnSkillDispatchEffectActor({ actorObject, stage: "init", spawnLocation: { x: 0, y: 0, z: 0 }, spawnRotation: null,
    attachment: { boneName: attachedBoneName, anchor: { root: bone, isValid: () => true, ownerLastDrawnFrameId: () => ownerLastDrawnFrameId }, fixture: attachFixture },
    placedPose: sourcePlacementPose({ x: 0, y: 0, z: 0 }, { pitch: 0, yaw: 0, roll: 0 }), trail: null, lifeSpan: null, adjustLife: null, elapsedSeconds: 0, gaps: [] });
  const recording = recordingEmitterActorPlayback(scene, []);
  actor.attachPlayback(recording.playback);
  recording.playbackCalls.splice(0);
  for (const [index, tick] of ticks.entries()) {
    if (index === 0) continue;
    if (ticks[index - 1]!.actorAtDraw !== null) ownerLastDrawnFrameId = index - 1;
    if (tick.actorAtDraw !== null) lastDrawnBone = tick.actorAtDraw.location;
    putBoneAt(tick.actorAtDraw === null ? undrawnBoneLocation(lastDrawnBone) : lastDrawnBone);
    actor.update(tick.dt);
  }
  return { locationsAtAdvance: recording.locationsAtAdvance, placedLocations: recording.placedPoses.map(pose => pose.location), playbackCalls: recording.playbackCalls,
    inspection: actor.inspection(), release: () => { scene.dispose(); engine.dispose(); } };
}
