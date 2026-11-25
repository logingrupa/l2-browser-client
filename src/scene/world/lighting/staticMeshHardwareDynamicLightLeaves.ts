import type { GatheredHardwareLight } from "../../../environment/model/staticMeshHardwareLightGather";
import { sunLightEffect } from "../../../environment/model/staticMeshHardwareLightImportance";
import { indexNone, type BspNodeArrays } from "../bspVisibility/core/bspNodeArrays";
import { nodePlaneDistance } from "../bspVisibility/core/bspNodeSelector";

export type HardwarePartitionNodes = Pick<BspNodeArrays, "nodePlane" | "nodeFront" | "nodeBack" | "nodeLeaf" | "leafCount">;

export interface HardwarePartitionSides {
  readonly front: boolean;
  readonly back: boolean;
}

export type DynamicLightLeafSet = "visibility-walk" | "every-leaf-culling-off" | "every-leaf-outdoor-view" | "every-leaf-no-frame";

const rootNode = 0;
const backSide = 0;
const frontSide = 1;
const sidesPerNode = 2;

export function hardwarePartitionSides(distance: number, radius: number, effect: number): HardwarePartitionSides {
  if (effect === sunLightEffect) return { front: true, back: true };
  return { front: -radius < distance, back: distance < radius };
}

export function unculledPartitionLeaves(nodes: HardwarePartitionNodes, light: GatheredHardwareLight): number[] {
  const leaves: number[] = [], pending = [rootNode];
  const point = { x: light.position[0], y: light.position[1], z: light.position[2] };
  while (pending.length > 0) {
    const node = pending.pop()!;
    const sides = hardwarePartitionSides(nodePlaneDistance(nodes, node, point), light.radius, light.effect);
    for (const [side, reaches, child] of [[frontSide, sides.front, nodes.nodeFront[node]!], [backSide, sides.back, nodes.nodeBack[node]!]] as const) {
      if (!reaches) continue;
      if (child !== indexNone) pending.push(child);
      else if (nodes.nodeLeaf[node * sidesPerNode + side]! !== indexNone) leaves.push(nodes.nodeLeaf[node * sidesPerNode + side]!);
    }
  }
  return leaves.sort((left, right) => left - right);
}

export function dynamicLightsByLeaf<Light extends GatheredHardwareLight>(nodes: HardwarePartitionNodes, seededLights: readonly Light[]): Light[][] {
  const byLeaf: Light[][] = Array.from({ length: nodes.leafCount }, () => []);
  for (const light of seededLights) for (const leaf of unculledPartitionLeaves(nodes, light)) byLeaf[leaf]!.push(light);
  return byLeaf;
}
