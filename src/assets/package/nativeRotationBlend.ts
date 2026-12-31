import { Quaternion } from "@babylonjs/core/Maths/math.vector";
import { committedNativeRotationBlendConstants } from "./nativeRotationBlendConstants";

export const nativeTrackSamplerSource = "RW-14 q1 a3eb4b99 and q2 87d1a8d5 (rea-deliveries/20261231-track-layout-rw14, manifest c80a8f8c), RW-17b q4 911b30c4 "
  + "(rea-deliveries/20261231-skeletal-layout-rw17b, manifest e166455c): Sample 0x106bb660 takes the last key at or before the time and blends to "
  + "the next key; from the last key to TrackTime it blends to key 0, negating key 0 only for that step when |B + A|^2 < |B - A|^2 (0x106b5690). "
  + "Blend 0x106ae050 runs under x87 control word 0x027f, 53-bit, in every game-thread call and rounds to float32 only at each store: the "
  + "native-order dot once at 0x106ae07e, held above the f64 at 0x108e2140, linear above the f32 at 0x108e213c and spherical otherwise, then "
  + "normalized when the float32 squared length reaches the f32 at 0x108a7494, and otherwise (below it or unordered, 0x106ae23b) set to native "
  + "(0, 0, the f32 at 0x1089df54, 0) (recipes/animation/native-rotation-blend-constants.json). PlayAnim "
  + "0x106b2fa0 ends a one-shot clip at position 1 - 1/numFrames, the last key, on the float32 key time grid the converter writes; "
  + "sampler-cases.json holds 54 client results at tolerance 1.5e-6 and blend-samples.json 148 client results bit for bit.";

const blendConstants = committedNativeRotationBlendConstants;

export function nativeOrderRotationDot(from: Quaternion, to: Quaternion): number {
  return Math.fround(((from.x * to.x + from.z * to.z) + from.y * to.y) + from.w * to.w);
}

function blendWeightsOfDot(dot: number, amount: number): readonly [number, number] {
  if (dot > blendConstants.linearDotThreshold) return [Math.fround(1 - amount), amount];
  const angle = Math.fround(Math.acos(dot)), inverseSine = Math.fround(1 / Math.sin(angle));
  return [Math.fround(Math.sin((1 - amount) * angle) * inverseSine), Math.fround(Math.sin(amount * angle) * inverseSine)];
}

export function blendNativeRotationToRef(from: Quaternion, to: Quaternion, amount: number, result: Quaternion): Quaternion {
  const storedAmount = Math.fround(amount), dot = nativeOrderRotationDot(from, to);
  if (dot > blendConstants.heldDotThreshold) return result.copyFrom(from);
  const [fromWeight, toWeight] = blendWeightsOfDot(dot, storedAmount);
  const x = Math.fround(fromWeight * from.x + toWeight * to.x), y = Math.fround(fromWeight * from.y + toWeight * to.y);
  const z = Math.fround(fromWeight * from.z + toWeight * to.z), w = Math.fround(fromWeight * from.w + toWeight * to.w);
  const lengthSquared = Math.fround(((x * x + z * z) + y * y) + w * w);
  if (!(lengthSquared >= blendConstants.normalizeLengthSquaredMinimum)) return result.set(0, blendConstants.degenerateResultNativeZ, 0, 0);
  const inverseLength = Math.fround(1 / Math.fround(Math.sqrt(lengthSquared)));
  return result.set(Math.fround(inverseLength * x), Math.fround(inverseLength * y), Math.fround(inverseLength * z), Math.fround(inverseLength * w));
}

export function nativeWrapRotationTarget(last: Quaternion, first: Quaternion): Quaternion {
  const sum = first.add(last), difference = first.subtract(last);
  return sum.lengthSquared() < difference.lengthSquared() ? first.scale(-1) : first;
}
