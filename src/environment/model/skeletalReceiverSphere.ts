import type { NativeVector3 } from "./lightmapRebuild/lightmapRebuildTypes";
import type { NativePlane } from "./nativePlane";

const f32 = Math.fround;
const axes = [0, 1, 2] as const;

export function combinedSkeletalRenderSphere(worldSpheres: readonly NativePlane[]): NativePlane {
  if (worldSpheres.length === 0) throw new Error("A skeletal render sphere combines the base mesh sphere and its present submesh spheres; none was given.");
  const minimum = axes.map(axis => Math.min(...worldSpheres.map(sphere => f32(sphere[axis] - sphere[3]))));
  const maximum = axes.map(axis => Math.max(...worldSpheres.map(sphere => f32(sphere[axis] + sphere[3]))));
  const span = Math.max(...axes.map(axis => f32(maximum[axis]! - minimum[axis]!)));
  const centre = axes.map(axis => f32(f32(minimum[axis]! + maximum[axis]!) * 0.5));
  return [centre[0]!, centre[1]!, centre[2]!, f32(span * 0.5)];
}

export function rootShiftedReceiverSphere(renderSphere: NativePlane, rootBoneOrigin: NativeVector3, actorLocation: NativeVector3): NativePlane {
  const shifted = axes.map(axis => f32(renderSphere[axis] + f32(rootBoneOrigin[axis] - actorLocation[axis])));
  return [shifted[0]!, shifted[1]!, shifted[2]!, renderSphere[3]];
}
