import type { HardwarePartitionNodes } from "../../src/scene/world/lighting/staticMeshHardwareDynamicLightLeaves";

export const emptyPartitionNodes: HardwarePartitionNodes = {
  nodePlane: new Float32Array(0), nodeFront: new Int32Array(0), nodeBack: new Int32Array(0), nodeLeaf: new Int32Array(0), leafCount: 0,
};
