import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { fixedFunctionPositionalDiffuseSum } from "../../../environment/model/fixedFunctionVertexLighting";
import type { NativeVector3 } from "../../../environment/model/lightmapRebuild/lightmapRebuildTypes";
import type { BgraBytes } from "../../../environment/model/nativeColourBytes";
import { terrainFixedFunctionDiffuse } from "../../../environment/model/terrainFixedFunctionDiffuse";
import { terrainSectorVertexCount } from "../../../environment/model/terrainSectorLayout";
import { worldPositionToSource } from "../../../world/sourceFrame";
import type { RebuildFieldResult } from "./rebuildFieldReaders";
import type { TerrainSectorGroup } from "./terrainSectorGroupLights";

export interface KeyedTerrainMesh {
  readonly mesh: Mesh;
  readonly ownerStarts: Int32Array;
  readonly owners: Int32Array;
  readonly firstOwners: Int32Array;
  readonly colours: Float32Array;
}

export type TerrainSectorGroups = readonly RebuildFieldResult<TerrainSectorGroup>[];

export const terrainSectorBoundaryColourSplitReason = "terrain-sector-boundary-colour-split";
const terrainMeshVertexStreamAbsentPrefix = "terrain-mesh-vertex-stream-absent:";
const colourChannels = 4;
const vectorComponents = 3;
const emptyGroupDiffuseSum: NativeVector3 = [0, 0, 0];

const sectorOf = (owner: number) => Math.floor(owner / terrainSectorVertexCount);
const sameLights = (first: readonly number[], second: readonly number[]) => first.length === second.length && first.every((light, index) => light === second[index]);

function boundGroupOf(groups: TerrainSectorGroups, owner: number): TerrainSectorGroup {
  const group = groups[sectorOf(owner)]!;
  if (group.status !== "resolved") throw new Error(`Terrain sector ${sectorOf(owner)} has no resolved light group.`);
  return group.value;
}

export function terrainMeshGroupGap(keyed: KeyedTerrainMesh, groups: TerrainSectorGroups): string | null {
  let lit = false;
  for (let vertex = 0; vertex < keyed.firstOwners.length; vertex += 1) {
    const first = groups[sectorOf(keyed.firstOwners[vertex]!)]!;
    if (first.status !== "resolved") return first.reason;
    lit ||= first.value.records.length > 0;
    for (let entry = keyed.ownerStarts[vertex]!; entry < keyed.ownerStarts[vertex + 1]!; entry += 1) {
      const owner = groups[sectorOf(keyed.owners[entry]!)]!;
      if (owner.status !== "resolved") return owner.reason;
      if (!sameLights(owner.value.lightExports, first.value.lightExports)) return terrainSectorBoundaryColourSplitReason;
    }
  }
  const streamPresent = keyed.mesh.isVerticesDataPresent(VertexBuffer.PositionKind) && keyed.mesh.isVerticesDataPresent(VertexBuffer.NormalKind);
  return lit && !streamPresent ? `${terrainMeshVertexStreamAbsentPrefix}${keyed.mesh.name}` : null;
}

function sourceVectorAt(components: ArrayLike<number>, vertex: number, scale: (vector: NativeVector3) => NativeVector3): NativeVector3 {
  const start = vertex * vectorComponents;
  return scale([components[start]!, components[start + 1]!, components[start + 2]!]);
}

const sourcePosition = ([x, y, z]: NativeVector3): NativeVector3 => {
  const source = worldPositionToSource({ x, y, z });
  return [source.x, source.y, source.z];
};
const sourceNormal = ([x, y, z]: NativeVector3): NativeVector3 => [x, z, y];

export function writeTerrainMeshDiffuse(keyed: KeyedTerrainMesh, finalBgra: Uint8Array, groups: TerrainSectorGroups): void {
  const { mesh, firstOwners, colours } = keyed;
  const positions = mesh.getVerticesData(VertexBuffer.PositionKind), normals = mesh.getVerticesData(VertexBuffer.NormalKind);
  firstOwners.forEach((owner, vertex) => {
    const start = owner * colourChannels;
    const colour0: BgraBytes = [finalBgra[start]!, finalBgra[start + 1]!, finalBgra[start + 2]!, finalBgra[start + 3]!];
    const { records } = boundGroupOf(groups, owner);
    const groupLightDiffuseSum = records.length === 0 ? emptyGroupDiffuseSum
      : fixedFunctionPositionalDiffuseSum(records, sourceVectorAt(positions!, vertex, sourcePosition), sourceVectorAt(normals!, vertex, sourceNormal));
    colours.set(terrainFixedFunctionDiffuse(colour0, groupLightDiffuseSum), vertex * colourChannels);
  });
  if (mesh.isVerticesDataPresent(VertexBuffer.ColorKind)) mesh.updateVerticesData(VertexBuffer.ColorKind, colours);
  else mesh.setVerticesData(VertexBuffer.ColorKind, colours, true, colourChannels);
  mesh.useVertexColors = false;
}
