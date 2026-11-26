import { indexNone, type BspNodeArrays } from "./bspNodeArrays";

export type NativeBox = readonly [minimumX: number, minimumY: number, minimumZ: number, maximumX: number, maximumY: number, maximumZ: number];

type BoxLeafNodes = Pick<BspNodeArrays, "nodePlane" | "nodeFront" | "nodeBack" | "nodeLeaf">;

const f32 = Math.fround;
const rootNode = 0;
const backSide = 0;
const frontSide = 1;
const sidesPerNode = 2;
const planeComponents = 4;

export function unionNativeBoxes(boxes: readonly NativeBox[]): NativeBox {
  if (boxes.length === 0) throw new Error("A box union needs at least one box.");
  const minimum = (axis: number) => Math.min(...boxes.map(box => box[axis]!));
  const maximum = (axis: number) => Math.max(...boxes.map(box => box[axis + 3]!));
  return [minimum(0), minimum(1), minimum(2), maximum(0), maximum(1), maximum(2)];
}

export function boxLeaves(nodes: BoxLeafNodes, box: NativeBox): number[] {
  const extent = [0, 1, 2].map(axis => f32(f32(box[axis + 3]! - box[axis]!) * 0.5));
  const centre = [0, 1, 2].map(axis => f32(box[axis]! + extent[axis]!));
  const leaves: number[] = [], pending = [rootNode];
  while (pending.length > 0) {
    const node = pending.pop()!, offset = node * planeComponents, plane = nodes.nodePlane;
    const push = f32(Math.abs(f32(plane[offset + 1]! * extent[1]!)) + Math.abs(f32(plane[offset]! * extent[0]!)) + Math.abs(f32(plane[offset + 2]! * extent[2]!)));
    const distance = f32(plane[offset]! * centre[0]! + plane[offset + 1]! * centre[1]! + plane[offset + 2]! * centre[2]! - plane[offset + 3]!);
    for (const [side, child, reaches] of [[backSide, nodes.nodeBack[node]!, distance < push], [frontSide, nodes.nodeFront[node]!, -distance < push]] as const) {
      if (!reaches) continue;
      if (child !== indexNone) pending.push(child);
      else if (nodes.nodeLeaf[node * sidesPerNode + side]! !== indexNone) leaves.push(nodes.nodeLeaf[node * sidesPerNode + side]!);
    }
  }
  return leaves;
}
