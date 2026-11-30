import { vectorRotation } from "../../../environment/model/lightmapRebuild/rotatorVector";
import type { Vector3 } from "../../../shared/math/vector3";

const headingMask = 65535;

export function headingTowards(from: Vector3, to: Vector3): number {
  return vectorRotation([Math.fround(to.x - from.x), Math.fround(to.y - from.y), Math.fround(to.z - from.z)]).yaw & headingMask;
}
