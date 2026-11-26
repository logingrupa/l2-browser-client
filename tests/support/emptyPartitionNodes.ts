import type { TilePartitionNodes } from "../../src/scene/world/lighting/tileLightingVisibility";

export const emptyPartitionNodes: TilePartitionNodes = {
  nodePlane: new Float32Array(0), nodeFront: new Int32Array(0), nodeBack: new Int32Array(0), nodeLeaf: new Int32Array(0), leafCount: 0, leafZone: new Uint8Array(0),
};
