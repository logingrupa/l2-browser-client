import { expect } from "vitest";
import type { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { emitterDrawFrame, placeActorLocationFrame, type EmitterDrawFrames } from "../../../src/effects/particles/render/emitterDrawFrames";
import { createParticleInstanceBuffers, PARTICLE_MATRIX_STRIDE, writeParticleInstances } from "../../../src/effects/particles/render/particleInstances";
import type { EmitterSimulation } from "../../../src/effects/particles/sim/emitterActor";
import { worldPositionToSource } from "../../../src/world/sourceFrame";
import { float32Step } from "./emitterCoordsRw22Emitters";
import { sizeTwoPlaneGeometryBox } from "./particleGeometryBoxes";

type SourceTriple = readonly [number, number, number];

export interface CapturedActorPose {
  readonly location: SourceTriple;
  readonly rotation: SourceTriple;
}

export interface DrawnParticleInstance {
  readonly metres: SourceTriple;
  readonly source: SourceTriple;
  readonly sourceRows: readonly [SourceTriple, SourceTriple, SourceTriple];
}

function frameTranslationMetres(frame: TransformNode): [number, number, number] {
  const translation: [number, number, number] = [0, 0, 0];
  for (let node: TransformNode | null = frame; node !== null; node = node.parent as TransformNode | null) {
    expect(node.rotationQuaternion === null && node.rotation.asArray().every(angle => angle === 0) && node.scaling.asArray().every(scale => scale === 1)).toBe(true);
    translation[0] += node.position.x; translation[1] += node.position.y; translation[2] += node.position.z;
  }
  return translation;
}

export function drawnParticleInstances(frames: EmitterDrawFrames, emitter: EmitterSimulation, pose: CapturedActorPose): DrawnParticleInstance[] {
  const [x, y, z] = pose.location, [pitch, yaw, roll] = pose.rotation;
  placeActorLocationFrame(frames, { x, y, z });
  const frameMetres = frameTranslationMetres(emitterDrawFrame(frames, emitter.storageSpace));
  const buffers = createParticleInstanceBuffers(emitter.columns.capacity, sizeTwoPlaneGeometryBox);
  const count = writeParticleInstances(emitter, buffers, { actorRotation: { pitch, yaw, roll }, cameraSourceLocation: null, colourOverride: null, atlasOverride: null });
  return Array.from({ length: count }, (_, instance) => {
    const matrix = buffers.matrices.subarray(instance * PARTICLE_MATRIX_STRIDE, (instance + 1) * PARTICLE_MATRIX_STRIDE);
    const metres: [number, number, number] = [matrix[12]!, matrix[13]!, matrix[14]!];
    const world = worldPositionToSource({ x: metres[0] + frameMetres[0], y: metres[1] + frameMetres[1], z: metres[2] + frameMetres[2] });
    const sourceRow = (offset: number): SourceTriple => [matrix[offset]!, matrix[offset + 2]!, matrix[offset + 1]!];
    return { metres, source: [world.x, world.y, world.z], sourceRows: [sourceRow(0), sourceRow(8), sourceRow(4)] };
  });
}

function drawTolerance(native: number, instanceMetres: number): number {
  return float32Step(native) / 2 + 100 * float32Step(instanceMetres) / 2;
}

export function largestDrawGapRatio(instance: DrawnParticleInstance, native: readonly number[]): number {
  const metresOfSourceAxis = [instance.metres[0], instance.metres[2], instance.metres[1]];
  return Math.max(...instance.source.map((value, axis) => Math.abs(value - native[axis]!) / drawTolerance(native[axis]!, metresOfSourceAxis[axis]!)));
}
