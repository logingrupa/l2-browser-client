import { Quaternion } from "@babylonjs/core/Maths/math.vector";

export const nativeTrackSamplerSource = "RW-14 q1 a3eb4b99 and q2 87d1a8d5 (rea-deliveries/20261231-track-layout-rw14, manifest c80a8f8c): "
  + "Sample 0x106bb660 takes the last key at or before the time and blends to the next key; from the last key to TrackTime it blends to key 0, "
  + "negating key 0 only for that step when |B + A|^2 < |B - A|^2 (0x106b5690). Blend 0x106ae050 holds key i while the float32 dot exceeds "
  + "0.99999988079071, blends linearly and normalizes above 0.55, and blends spherically otherwise. PlayAnim 0x106b2fa0 ends a one-shot clip "
  + "at position 1 - 1/numFrames, the last key, on the float32 key time grid the converter writes; sampler-cases.json holds 54 client results at "
  + "tolerance 1.5e-6. The dot rounds to float32 after every multiply and add, which only the 24-bit x87 precision mode gives; the mode is "
  + "unverified (RW-17), and no RW-14 case samples a key pair where the two readings differ.";

const heldRotationDotThreshold = Math.fround(0.99999988079071);
const linearRotationDotThreshold = Math.fround(0.55);

export function nativeOrderFloat32Dot(from: Quaternion, to: Quaternion): number {
  let dot = Math.fround(from.x * to.x);
  dot = Math.fround(dot + Math.fround(from.z * to.z));
  dot = Math.fround(dot + Math.fround(from.y * to.y));
  return Math.fround(dot + Math.fround(from.w * to.w));
}

function writeNormalizedWeightedSum(from: Quaternion, to: Quaternion, fromWeight: number, toWeight: number, result: Quaternion): Quaternion {
  result.set(fromWeight * from.x + toWeight * to.x, fromWeight * from.y + toWeight * to.y,
    fromWeight * from.z + toWeight * to.z, fromWeight * from.w + toWeight * to.w);
  return result.normalize();
}

export function blendNativeRotationToRef(from: Quaternion, to: Quaternion, amount: number, result: Quaternion): Quaternion {
  const dot = nativeOrderFloat32Dot(from, to);
  if (dot > heldRotationDotThreshold) return result.copyFrom(from);
  if (dot > linearRotationDotThreshold) return writeNormalizedWeightedSum(from, to, 1 - amount, amount, result);
  const angle = Math.acos(dot), sine = Math.sin(angle);
  return writeNormalizedWeightedSum(from, to, Math.sin((1 - amount) * angle) / sine, Math.sin(amount * angle) / sine, result);
}

export function nativeWrapRotationTarget(last: Quaternion, first: Quaternion): Quaternion {
  const sum = first.add(last), difference = first.subtract(last);
  return sum.lengthSquared() < difference.lengthSquared() ? first.scale(-1) : first;
}
