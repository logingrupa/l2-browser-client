import { FOG_CONSTANTS } from "../../materials/ue2/model/constants/fogConstants";
import type { Vector3 } from "../../shared/math/vector3";
import type { PhysicsVolumeOctreeBox } from "./lighting/tilePhysicsVolumeRecords";

export type OctreeBranchWalkEnd = "point-on-split-plane" | "stopped-at-node" | "reached-leaf";

export type OctreeBranchNodeVisitor<Context> = (context: Context, centreX: number, centreY: number, centreZ: number, halfwidth: number) => boolean;

const { rootHalfwidth, splitWhenChildHalfwidthAbove } = FOG_CONSTANTS.volumeTieOctree.runtimeDefault;

const childCentreComponent = (point: number, centre: number, childHalfwidth: number) => point > centre ? centre + childHalfwidth : centre - childHalfwidth;

export function walkSplittableOctreeBranch<Context>(point: Vector3, context: Context, visitNode: OctreeBranchNodeVisitor<Context>): OctreeBranchWalkEnd {
  let centreX = 0, centreY = 0, centreZ = 0, halfwidth: number = rootHalfwidth;
  while (halfwidth * 0.5 > splitWhenChildHalfwidthAbove) {
    if (point.x === centreX || point.y === centreY || point.z === centreZ) return "point-on-split-plane";
    if (visitNode(context, centreX, centreY, centreZ, halfwidth)) return "stopped-at-node";
    const childHalfwidth = halfwidth * 0.5;
    centreX = childCentreComponent(point.x, centreX, childHalfwidth);
    centreY = childCentreComponent(point.y, centreY, childHalfwidth);
    centreZ = childCentreComponent(point.z, centreZ, childHalfwidth);
    halfwidth = childHalfwidth;
  }
  return "reached-leaf";
}

function octreeBoxContainsNode(box: PhysicsVolumeOctreeBox, centreX: number, centreY: number, centreZ: number, halfwidth: number): boolean {
  return box.minimum.x <= centreX - halfwidth && box.maximum.x >= centreX + halfwidth && box.minimum.y <= centreY - halfwidth
    && box.maximum.y >= centreY + halfwidth && box.minimum.z <= centreZ - halfwidth && box.maximum.z >= centreZ + halfwidth;
}

export function tieWinnerSitsInQueryLeaf(point: Vector3, winnerOctreeBox: PhysicsVolumeOctreeBox | null): boolean {
  return winnerOctreeBox !== null && walkSplittableOctreeBranch(point, winnerOctreeBox, octreeBoxContainsNode) === "reached-leaf";
}
