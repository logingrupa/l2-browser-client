import { readTypedPayload, type TypedPayload } from "../../src/shared/typedPayload";
import { jsonBytes, sha256Hex } from "./nativeTileFixtureStore";
import { writeTypedPayloadFixture, type TypedPayloadFixture, type TypedPayloadFixtureArray } from "./typedPayloadFixture";

export const collisionFixtureMetadata = { sourceSha256: "ab".repeat(32), converterVersion: "collision-fixture-1" } as const;
export const terrainHeightOrigin = 32767;
const tileZeroZeroSourceX = -655360;
const tileZeroZeroSourceY = -589824;
export const fixtureAnchorX = tileZeroZeroSourceX + 128;
export const fixtureAnchorY = tileZeroZeroSourceY + 128;

export const boxHalfExtent = 64;
export const boxPlanes = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]] as const;

export function boxFacePolygon(normal: readonly [number, number, number]): number[] {
  const axis = normal.findIndex(component => component !== 0), sign = normal[axis]!;
  const tangentAxes = [0, 1, 2].filter(otherAxis => otherAxis !== axis) as [number, number];
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  return corners.flatMap(([first, second]) => {
    const point = [0, 0, 0];
    point[axis] = sign * boxHalfExtent;
    point[tangentAxes[0]] = first! * boxHalfExtent;
    point[tangentAxes[1]] = second! * boxHalfExtent;
    return point;
  });
}

export function float32Words(values: readonly number[]): number[] {
  return Array.from(new Int32Array(Float32Array.from(values).buffer));
}

const identityMatrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const translatedMatrix = (x: number, y: number, z: number) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];

export function collisionVolumeFixtureArrays(): TypedPayloadFixtureArray[] {
  const boxNodeCount = boxPlanes.length;
  return [
    { name: "VOLS.exportIndex", type: "uint32", values: [417] },
    { name: "VOLS.kind", type: "uint8", values: [0] },
    { name: "VOLS.decision", type: "uint8", values: [1] },
    { name: "VOLS.location", type: "float32", values: [1024, -2048, 96] },
    { name: "VOLS.rotation", type: "int32", values: [0, 16384, 0] },
    { name: "VOLS.drawScale", type: "float32", values: [1] },
    { name: "VOLS.drawScale3D", type: "float32", values: [1, 2, 1] },
    { name: "VOLS.prePivot", type: "float32", values: [0, 0, 0] },
    { name: "VOLS.transformProvenance", type: "uint8", values: [0, 0, 1, 1, 2] },
    { name: "VOLS.water", type: "uint8", values: [0] },
    { name: "VOLS.priority", type: "int32", values: [0] },
    { name: "VOLS.gravity", type: "float32", values: [0, 0, 0] },
    { name: "VOLS.terminalVelocity", type: "float32", values: [0] },
    { name: "VOLS.physicsFieldProvenance", type: "uint8", values: [3, 3, 3, 3] },
    { name: "VOLS.rootOutside", type: "uint8", values: [1] },
    { name: "VOLS.nodeStart", type: "uint32", values: [0] },
    { name: "VOLS.nodeCount", type: "uint32", values: [boxNodeCount] },
    { name: "VOLS.planes", type: "float32", values: boxPlanes.flatMap(normal => [...normal, boxHalfExtent]) },
    { name: "VOLS.front", type: "int32", values: boxPlanes.map(() => -1) },
    { name: "VOLS.back", type: "int32", values: boxPlanes.map((_, node) => node + 1 < boxNodeCount ? node + 1 : -1) },
    { name: "VOLS.nodeFlags", type: "uint8", values: boxPlanes.map(() => 0) },
    { name: "VOLS.vertexStart", type: "uint32", values: boxPlanes.map((_, node) => node * 4) },
    { name: "VOLS.vertexCount", type: "uint32", values: boxPlanes.map(() => 4) },
    { name: "VOLS.vertices", type: "float32", values: boxPlanes.flatMap(boxFacePolygon) },
  ];
}

export function collisionChunkFixtureArrays(): TypedPayloadFixtureArray[] {
  return [
    { name: "SMSH.vertexStart", type: "uint32", values: [0] },
    { name: "SMSH.vertexCount", type: "uint32", values: [4] },
    { name: "SMSH.indexStart", type: "uint32", values: [0] },
    { name: "SMSH.indexCount", type: "uint32", values: [6] },
    { name: "SMSH.positions", type: "float32", values: [0, 0, 0, 256, 0, 0, 256, 256, 0, 0, 256, 0] },
    { name: "SMSH.indices", type: "uint32", values: [0, 2, 1, 0, 3, 2] },
    { name: "PLAC.exportIndex", type: "uint32", values: [512] },
    { name: "PLAC.decision", type: "uint8", values: [1] },
    { name: "PLAC.mesh", type: "int32", values: [0] },
    { name: "PLAC.matrix", type: "float32", values: translatedMatrix(1500, -2500, 40) },
    { name: "MOVR.exportIndex", type: "uint32", values: [733] },
    { name: "MOVR.slot", type: "uint32", values: [0] },
    { name: "MOVR.collisionSource", type: "uint8", values: [0] },
    { name: "MOVR.mesh", type: "int32", values: [0] },
    { name: "MOVR.closedMatrix", type: "float32", values: identityMatrix },
    { name: "MOVR.openMatrix", type: "float32", values: translatedMatrix(0, 0, 136) },
    { name: "TERR.location", type: "float32", values: [-4096, -8192, 512] },
    { name: "TERR.terrainScale", type: "float32", values: [128, 128, 64] },
    { name: "TERR.heightmapSize", type: "uint32", values: [4, 4] },
    { name: "TERR.vertexRectangle", type: "uint32", values: [1, 1, 2, 2] },
    { name: "TERR.heights", type: "uint32", values: [32768, 32800, 32832, 32864] },
    { name: "TERR.quadVisibility", type: "uint8", values: [1] },
    { name: "TERR.edgeTurn", type: "uint8", values: [0] },
    { name: "TERR.lastColumnEdgeTurn", type: "uint8", values: [] },
    { name: "TERR.lastRowEdgeTurn", type: "uint8", values: [] },
  ];
}

export function emptyCrossTileStaticArrays(): TypedPayloadFixtureArray[] {
  return [
    { name: "SMSH.vertexStart", type: "uint32", values: [] }, { name: "SMSH.vertexCount", type: "uint32", values: [] },
    { name: "SMSH.indexStart", type: "uint32", values: [] }, { name: "SMSH.indexCount", type: "uint32", values: [] },
    { name: "SMSH.positions", type: "float32", values: [] }, { name: "SMSH.indices", type: "uint32", values: [] },
    { name: "PLAC.exportIndex", type: "uint32", values: [] }, { name: "PLAC.decision", type: "uint8", values: [] },
    { name: "PLAC.mesh", type: "int32", values: [] }, { name: "PLAC.matrix", type: "float32", values: [] },
  ];
}

export function collisionBspTreeFixtureArrays(): TypedPayloadFixtureArray[] {
  return [
    { name: "BSPT.planes", type: "float32", values: [0, 0, 1, 0, 1, 0, 0, 512, 0, 1, 0, -512] },
    { name: "BSPT.front", type: "int32", values: [1, -1, -1] },
    { name: "BSPT.back", type: "int32", values: [2, -1, -1] },
    { name: "BSPT.coplanar", type: "int32", values: [-1, -1, -1] },
    { name: "BSPT.nodeFlags", type: "uint8", values: [0, 1, 32] },
    { name: "BSPT.numVertices", type: "uint8", values: [3, 0, 4] },
    { name: "BSPT.collisionBound", type: "int32", values: [0, -1, 8] },
    { name: "BSPT.vertexPool", type: "int32", values: [0, -1, 3] },
    { name: "BSPT.vertexPoints", type: "int32", values: [0, 1, 2, 0, 1, 2, 3] },
    { name: "BSPT.points", type: "float32", values: [0, 0, 0, 512, 0, 0, 512, 512, 0, 0, 512, 0] },
    { name: "BSPT.leafHulls", type: "int32", values: [0, -1, ...float32Words([0, 0, -1, 512, 512, 0]), 2, -1, ...float32Words([0, 0, 0, 512, 512, 1])] },
    { name: "BSPT.rootOutside", type: "uint8", values: [1] },
    { name: "BSPT.surfaceFlags", type: "uint32", values: [0, 32, 2147483648] },
  ];
}

export function collisionTileFixtureArrays(): TypedPayloadFixtureArray[] {
  return [...collisionBspTreeFixtureArrays(), ...collisionVolumeFixtureArrays(), ...emptyCrossTileStaticArrays()];
}

export function replaceFixtureArray(arrays: readonly TypedPayloadFixtureArray[], name: string, values: readonly number[]): TypedPayloadFixtureArray[] {
  if (!arrays.some(array => array.name === name)) throw new Error(`Fixture has no array ${name}.`);
  return arrays.map(array => array.name === name ? { ...array, values } : array);
}

export function writeCollisionFixture(arrays: readonly TypedPayloadFixtureArray[]): TypedPayloadFixture {
  return writeTypedPayloadFixture(arrays, collisionFixtureMetadata);
}

export function readCollisionFixturePayload(arrays: readonly TypedPayloadFixtureArray[]): TypedPayload {
  const fixture = writeCollisionFixture(arrays);
  return readTypedPayload(JSON.parse(fixture.assetJsonText), fixture.payloadBytes);
}

export function emptyChunkArrays(): TypedPayloadFixtureArray[] {
  return collisionChunkFixtureArrays().map(array => ({ ...array, values: [] }));
}

export function flatCollisionTerrainArrays(): TypedPayloadFixtureArray[] {
  const terrainArrays: readonly [string, readonly number[]][] = [
    ["TERR.location", [fixtureAnchorX, fixtureAnchorY, 0]], ["TERR.terrainScale", [128, 128, 256]], ["TERR.heightmapSize", [4, 4]], ["TERR.vertexRectangle", [0, 0, 4, 4]],
    ["TERR.heights", Array.from({ length: 16 }, () => terrainHeightOrigin)], ["TERR.quadVisibility", Array.from({ length: 9 }, () => 1)],
    ["TERR.edgeTurn", Array.from({ length: 9 }, () => 0)], ["TERR.lastColumnEdgeTurn", [0, 0, 0]], ["TERR.lastRowEdgeTurn", [0, 0, 0, 0]],
  ];
  return terrainArrays.reduce((arrays, [name, values]) => replaceFixtureArray(arrays, name, values), emptyChunkArrays());
}

export function storedCollisionResource(folder: string, arrays: readonly TypedPayloadFixtureArray[]) {
  const fixture = writeCollisionFixture(arrays);
  const payloadBytes = new Uint8Array(fixture.payloadBytes);
  const assetBytes = jsonBytes({ ...fixture.assetRecord, payload: { file: "payload.bin", sha256: sha256Hex(payloadBytes), bytes: payloadBytes.byteLength } });
  const assetSha256 = sha256Hex(assetBytes), directory = `/l2/maps/${assetSha256}/${folder}`;
  return {
    resource: `${directory}/asset.json`, sha256: assetSha256, bytes: assetBytes.byteLength,
    responses: [[`${directory}/asset.json`, assetBytes], [`${directory}/payload.bin`, payloadBytes]] as [string, Uint8Array<ArrayBuffer>][],
  };
}
