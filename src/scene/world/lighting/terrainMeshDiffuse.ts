import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { fixedFunctionPositionalDiffuseSum } from "../../../environment/model/fixedFunctionVertexLighting";
import type { NativeVector3 } from "../../../environment/model/lightmapRebuild/lightmapRebuildTypes";
import type { NativePlane } from "../../../environment/model/nativePlane";
import { terrainFixedFunctionDiffuse } from "../../../environment/model/terrainFixedFunctionDiffuse";
import { terrainSectorVertexCount } from "../../../environment/model/terrainSectorLayout";
import { worldPositionToSource } from "../../../world/sourceFrame";
import type { RebuildFieldResult } from "./rebuildFieldReaders";
import { sameNumberLists } from "./sameNumberLists";
import type { TerrainSectorGroup, TerrainSectorGroups } from "./terrainSectorGroupLights";

interface TerrainMeshSourceStreams {
  readonly positions: Float64Array;
  readonly normals: Float64Array;
}

export interface TerrainMeshDiffuseWrites {
  sourceStreams: TerrainMeshSourceStreams | null;
  uploaded: boolean;
  readonly writtenColour0: Uint8Array;
  readonly writtenGroups: (RebuildFieldResult<TerrainSectorGroup> | null)[];
}

export interface KeyedTerrainMesh {
  readonly mesh: Mesh;
  readonly ownerStarts: Int32Array;
  readonly owners: Int32Array;
  readonly firstOwners: Int32Array;
  readonly colours: Float32Array;
  readonly diffuseWrites: TerrainMeshDiffuseWrites;
}

export const terrainSectorBoundaryColourSplitReason = "terrain-sector-boundary-colour-split";
const terrainMeshVertexStreamAbsentPrefix = "terrain-mesh-vertex-stream-absent:";
const colourChannels = 4;
const vectorComponents = 3;
const emptyGroupDiffuseSum: NativeVector3 = [0, 0, 0];
const colour0Scratch: [number, number, number, number] = [0, 0, 0, 0];
const sourcePositionScratch: [number, number, number] = [0, 0, 0];
const sourceNormalScratch: [number, number, number] = [0, 0, 0];

const sectorOf = (owner: number) => Math.floor(owner / terrainSectorVertexCount);

export function createTerrainMeshDiffuseWrites(vertexCount: number): TerrainMeshDiffuseWrites {
  return { sourceStreams: null, uploaded: false, writtenColour0: new Uint8Array(vertexCount * colourChannels), writtenGroups: new Array(vertexCount).fill(null) };
}

function boundGroupOf(group: RebuildFieldResult<TerrainSectorGroup>, owner: number): TerrainSectorGroup {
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
      if (!sameNumberLists(owner.value.lightExports, first.value.lightExports)) return terrainSectorBoundaryColourSplitReason;
    }
  }
  const streamPresent = keyed.mesh.isVerticesDataPresent(VertexBuffer.PositionKind) && keyed.mesh.isVerticesDataPresent(VertexBuffer.NormalKind);
  return lit && !streamPresent ? `${terrainMeshVertexStreamAbsentPrefix}${keyed.mesh.name}` : null;
}

function readSourceStreams(mesh: Mesh): TerrainMeshSourceStreams {
  const positions = mesh.getVerticesData(VertexBuffer.PositionKind)!, normals = mesh.getVerticesData(VertexBuffer.NormalKind)!;
  const sourcePositions = new Float64Array(positions.length), sourceNormals = new Float64Array(normals.length);
  for (let start = 0; start < positions.length; start += vectorComponents) {
    const source = worldPositionToSource({ x: positions[start]!, y: positions[start + 1]!, z: positions[start + 2]! });
    sourcePositions[start] = source.x; sourcePositions[start + 1] = source.y; sourcePositions[start + 2] = source.z;
  }
  for (let start = 0; start < normals.length; start += vectorComponents) {
    sourceNormals[start] = normals[start]!; sourceNormals[start + 1] = normals[start + 2]!; sourceNormals[start + 2] = normals[start + 1]!;
  }
  return { positions: sourcePositions, normals: sourceNormals };
}

function groupLightDiffuseSum(keyed: KeyedTerrainMesh, vertex: number, group: TerrainSectorGroup): NativeVector3 {
  if (group.records.length === 0) return emptyGroupDiffuseSum;
  const streams = keyed.diffuseWrites.sourceStreams ??= readSourceStreams(keyed.mesh);
  const start = vertex * vectorComponents;
  for (let component = 0; component < vectorComponents; component += 1) {
    sourcePositionScratch[component] = streams.positions[start + component]!;
    sourceNormalScratch[component] = streams.normals[start + component]!;
  }
  return fixedFunctionPositionalDiffuseSum(group.records, sourcePositionScratch, sourceNormalScratch);
}

function colour0Unchanged(writes: TerrainMeshDiffuseWrites, written: number, finalBgra: Uint8Array, start: number): boolean {
  for (let channel = 0; channel < colourChannels; channel += 1) if (writes.writtenColour0[written + channel] !== finalBgra[start + channel]) return false;
  return true;
}

function storeVertexDiffuse(colours: Float32Array, written: number, diffuse: NativePlane): boolean {
  let changed = false;
  for (let channel = 0; channel < colourChannels; channel += 1) {
    const stored = Math.fround(diffuse[channel]!);
    if (colours[written + channel] === stored) continue;
    colours[written + channel] = stored;
    changed = true;
  }
  return changed;
}

export function writeTerrainMeshDiffuse(keyed: KeyedTerrainMesh, finalBgra: Uint8Array, groups: TerrainSectorGroups): void {
  const { mesh, firstOwners, colours, diffuseWrites } = keyed;
  let coloursChanged = !diffuseWrites.uploaded;
  for (let vertex = 0; vertex < firstOwners.length; vertex += 1) {
    const owner = firstOwners[vertex]!, start = owner * colourChannels, written = vertex * colourChannels, group = groups[sectorOf(owner)]!;
    if (diffuseWrites.uploaded && diffuseWrites.writtenGroups[vertex] === group && colour0Unchanged(diffuseWrites, written, finalBgra, start)) continue;
    for (let channel = 0; channel < colourChannels; channel += 1) {
      diffuseWrites.writtenColour0[written + channel] = colour0Scratch[channel] = finalBgra[start + channel]!;
    }
    diffuseWrites.writtenGroups[vertex] = group;
    const diffuse = terrainFixedFunctionDiffuse(colour0Scratch, groupLightDiffuseSum(keyed, vertex, boundGroupOf(group, owner)));
    coloursChanged = storeVertexDiffuse(colours, written, diffuse) || coloursChanged;
  }
  if (!coloursChanged) return;
  if (mesh.isVerticesDataPresent(VertexBuffer.ColorKind)) mesh.updateVerticesData(VertexBuffer.ColorKind, colours);
  else mesh.setVerticesData(VertexBuffer.ColorKind, colours, true, colourChannels);
  mesh.useVertexColors = false;
  diffuseWrites.uploaded = true;
}
