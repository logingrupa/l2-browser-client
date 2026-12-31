import { readFileSync } from "node:fs";
import { Animation } from "@babylonjs/core/Animations/animation";
import { AnimationGroup } from "@babylonjs/core/Animations/animationGroup";
import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { createNativeClipPlayback, type NativeClipPlayback } from "../../../src/assets/package/nativeClipPlayback";

export interface CaseTrack {
  key: string; chunk: string; track: number; trackTime: number; numFrames: number; rate: number;
  keyTimes: number[]; rotations: number[][]; translations: number[][];
}
export interface SamplerCase { track: string; time: number; rotation: number[]; translation: number[] }
interface CaseTrackDocument { source: { tolerance: number; manifestSha256: string }; tracks: CaseTrack[]; cases: SamplerCase[] }

export const rw14CaseTracks = JSON.parse(readFileSync(new URL("../../fixtures/track-sampler-rw14/case-tracks.json", import.meta.url), "utf8")) as CaseTrackDocument;

export interface TrackTarget { position: Vector3; rotationQuaternion: Quaternion }

const servedGltfFramesPerSecond = 60;

function keyFramesOfEncoding(track: CaseTrack, valueCount: number, gltfKeyTimes: boolean): number[] {
  const keyTimes = valueCount === 1 ? [0] : track.keyTimes;
  return keyTimes.map(keyTime => gltfKeyTimes ? Math.fround(keyTime / track.rate) * servedGltfFramesPerSecond : keyTime);
}

export function withCaseTrack(track: CaseTrack, mode: "loop" | "once", body: (playback: NativeClipPlayback, target: TrackTarget) => void, gltfKeyTimes = false): void {
  const engine = new NullEngine(), scene = new Scene(engine), group = new AnimationGroup(track.key, scene);
  try {
    const target: TrackTarget = { position: Vector3.Zero(), rotationQuaternion: Quaternion.Identity() };
    const framesPerSecond = gltfKeyTimes ? servedGltfFramesPerSecond : track.rate;
    const rotation = new Animation("rotation", "rotationQuaternion", framesPerSecond, Animation.ANIMATIONTYPE_QUATERNION);
    const rotationFrames = keyFramesOfEncoding(track, track.rotations.length, gltfKeyTimes);
    rotation.setKeys(track.rotations.map(([x, y, z, w], index) => ({ frame: rotationFrames[index]!, value: new Quaternion(x, y, z, w) })));
    const position = new Animation("position", "position", framesPerSecond, Animation.ANIMATIONTYPE_VECTOR3);
    const positionFrames = keyFramesOfEncoding(track, track.translations.length, gltfKeyTimes);
    position.setKeys(track.translations.map(([x, y, z], index) => ({ frame: positionFrames[index]!, value: new Vector3(x, y, z) })));
    group.addTargetedAnimation(rotation, target); group.addTargetedAnimation(position, target);
    body(createNativeClipPlayback(group, { durationSeconds: track.numFrames / track.rate, frameCount: track.numFrames }, mode), target);
  } finally { scene.dispose(); engine.dispose(); }
}
