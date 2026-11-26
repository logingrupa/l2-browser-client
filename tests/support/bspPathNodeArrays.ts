import { indexNone, type BspNodeArrays } from "../../src/scene/world/bspVisibility/core/bspNodeArrays";
import { zoneSetWordCount } from "../../src/scene/world/bspVisibility/core/zoneSet";

export interface BspPathNode {
  readonly node: number;
  readonly plane: readonly [number, number, number, number];
  readonly front: number;
  readonly back: number;
  readonly leaf: readonly [number, number];
  readonly zone: readonly [number, number];
}

export const offPathLeaf = -2;
const planeComponentCount = 4;
const sidesPerNode = 2;

export function pathNodeArrays(nodeCount: number, nodes: readonly BspPathNode[]): BspNodeArrays {
  const nodePlane = new Float32Array(nodeCount * planeComponentCount), nodeFront = new Int32Array(nodeCount).fill(indexNone);
  const nodeBack = new Int32Array(nodeCount).fill(indexNone), nodeLeaf = new Int32Array(nodeCount * sidesPerNode).fill(offPathLeaf);
  const nodeZone = new Uint8Array(nodeCount * sidesPerNode);
  for (const node of nodes) {
    nodePlane.set(node.plane, node.node * planeComponentCount);
    nodeFront[node.node] = node.front;
    nodeBack[node.node] = node.back;
    nodeLeaf.set(node.leaf, node.node * sidesPerNode);
    nodeZone.set(node.zone, node.node * sidesPerNode);
  }
  return { nodeCount, nodePlane, nodeFront, nodeBack, nodeCoplanar: new Int32Array(nodeCount).fill(indexNone), nodeLeaf, nodeZone,
    nodeZoneSet: new Uint32Array(nodeCount * zoneSetWordCount), nodeRenderBound: new Int32Array(nodeCount).fill(indexNone),
    nodeSphere: new Float32Array(nodeCount * planeComponentCount),
    nodeSurface: new Int32Array(nodeCount), nodeSurfaceFlags: new Uint32Array(nodeCount), nodeSection: new Int32Array(nodeCount).fill(indexNone),
    nodeDrawable: new Uint8Array(nodeCount), boundBox: new Float32Array(0), boundValid: new Uint8Array(0), leafCount: 0, leafZone: new Uint8Array(0) };
}
