import { terrainSectorGridQuads, terrainSectorVertexCount, terrainSectorVertexOfQuadCorner } from "../../../environment/model/terrainSectorLayout";

export type TerrainMeshSectorVertices =
  | { readonly status: "keyed"; readonly ownerStarts: Int32Array; readonly ownerSectorVertices: Int32Array }
  | { readonly status: "gap"; readonly reason: string };

type SampleKey = readonly [column: number, row: number];

interface MeshQuadGrid {
  readonly origin: SampleKey;
  readonly quads: SampleKey;
}

export const terrainSampleKeysUnstagedReason = "terrain-sample-keys-unstaged";
const terrainSampleKeysInvalidPrefix = "terrain-sample-keys-invalid:";
const terrainSampleOutsideMapPrefix = "terrain-sample-outside-intensity-map:";
const lastQuad = terrainSectorGridQuads - 1;
const keyStride = terrainSectorGridQuads + 1;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
const isCountPair = (value: unknown): value is [number, number] => Array.isArray(value) && value.length === 2 && value.every(isCount);
const sampleKeyNumber = (column: number, row: number) => row * keyStride + column;

function gltfExtrasOf(metadata: unknown): Record<string, unknown> | null {
  if (!isRecord(metadata) || !isRecord(metadata.gltf) || !isRecord(metadata.gltf.extras)) return null;
  return metadata.gltf.extras;
}

function meshQuadGrid(grid: unknown): MeshQuadGrid | null {
  if (!isRecord(grid) || !isCountPair(grid.offset) || !isCountPair(grid.quads)) return null;
  return { origin: grid.offset, quads: grid.quads };
}

function gridSampleKeys({ origin, quads }: MeshQuadGrid): SampleKey[] {
  const keys: SampleKey[] = [];
  for (let row = origin[1]; row <= origin[1] + quads[1]; row += 1) for (let column = origin[0]; column <= origin[0] + quads[0]; column += 1) keys.push([column, row]);
  return keys;
}

function meshQuadTest(grid: MeshQuadGrid, meshVertices: ReadonlySet<number>): (quadColumn: number, quadRow: number) => boolean {
  const { origin, quads } = grid;
  const isGridQuad = (quadColumn: number, quadRow: number) => quadColumn >= origin[0] && quadColumn < origin[0] + quads[0] && quadRow >= origin[1] && quadRow < origin[1] + quads[1];
  const hasCorners = (quadColumn: number, quadRow: number) => [0, 1].every(down => [0, 1].every(across => meshVertices.has(sampleKeyNumber(quadColumn + across, quadRow + down))));
  return (quadColumn, quadRow) => isGridQuad(quadColumn, quadRow) || ((quadColumn === lastQuad || quadRow === lastQuad) && hasCorners(quadColumn, quadRow));
}

function ownersOfVertex([column, row]: SampleKey, isMeshQuad: (quadColumn: number, quadRow: number) => boolean): number[] {
  const owners: number[] = [];
  for (const quadRow of [row - 1, row]) for (const quadColumn of [column - 1, column]) {
    if (quadColumn < 0 || quadRow < 0 || quadColumn > lastQuad || quadRow > lastQuad || !isMeshQuad(quadColumn, quadRow)) continue;
    const { sectorIndex, vertexIndex } = terrainSectorVertexOfQuadCorner(quadColumn, quadRow, column, row);
    const owner = sectorIndex * terrainSectorVertexCount + vertexIndex;
    if (!owners.includes(owner)) owners.push(owner);
  }
  return owners;
}

export function terrainMeshSectorVertices(meshName: string, metadata: unknown, vertexCount: number): TerrainMeshSectorVertices {
  const extras = gltfExtrasOf(metadata);
  if (extras === null || !("nativeSampleGrid" in extras) || !("seamSampleKeys" in extras)) return { status: "gap", reason: terrainSampleKeysUnstagedReason };
  const grid = meshQuadGrid(extras.nativeSampleGrid), seamKeys = extras.seamSampleKeys;
  const invalid = { status: "gap", reason: `${terrainSampleKeysInvalidPrefix}${meshName}` } as const;
  if (grid === null || !Array.isArray(seamKeys) || !seamKeys.every(isCountPair)) return invalid;
  const keys = [...gridSampleKeys(grid), ...(seamKeys as SampleKey[])];
  if (keys.length !== vertexCount) return invalid;
  const outside = keys.find(([column, row]) => column > terrainSectorGridQuads || row > terrainSectorGridQuads);
  if (outside !== undefined) return { status: "gap", reason: `${terrainSampleOutsideMapPrefix}${meshName}:${outside[0]},${outside[1]}` };
  const isMeshQuad = meshQuadTest(grid, new Set(keys.map(([column, row]) => sampleKeyNumber(column, row))));
  const ownerStarts = new Int32Array(vertexCount + 1), owners: number[] = [];
  for (const [vertex, key] of keys.entries()) {
    const vertexOwners = ownersOfVertex(key, isMeshQuad);
    if (vertexOwners.length === 0) return invalid;
    owners.push(...vertexOwners);
    ownerStarts[vertex + 1] = owners.length;
  }
  return { status: "keyed", ownerStarts, ownerSectorVertices: Int32Array.from(owners) };
}
