import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Material } from "@babylonjs/core/Materials/material";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { Scene } from "@babylonjs/core/scene";
import { afterEach, describe, expect, it, vi } from "vitest";
import { hourlyEnvironmentAt } from "../support/hourlyLightingInputsFixture";
import { Constants } from "@babylonjs/core/Engines/constants";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { inspectNativeSampler } from "../../src/materials/ue2/babylon/samplerTextures";
import { TEXTURE_COMPRESSION_BC_UNAVAILABLE_REASON } from "../../src/materials/ue2/model/textureMipChain";
import { liveBoundStage, liveLightmapTexture } from "../support/textureSamplersFixture";
import { FOG_DISABLED, type LoadedNativeMaterial } from "../../src/materials/ue2/babylon/material";
import { parseMaterialProgram } from "../../src/materials/ue2/model/materialProgram";
import { compileMaterialStagePlan } from "../../src/materials/ue2/model/stagePlan";
import type { NativeBspNodeRange, NativeBspSection } from "../../src/scene/world/nativeBspResources";
import { bindTileLighting, type TileLightingBspChunk } from "../../src/scene/world/lighting/bindTileLighting";
import { bspStageColourOperation } from "../../src/scene/world/lighting/bspDrawStage";
import { decodeTileLighting, type TileLightingModel } from "../../src/scene/world/lighting/decodeTileLighting";
import { decodeDxt1Texels, dxt1ByteCount, lightmapPageAtHour } from "../../src/scene/world/lighting/lightmapPages";
import {
  sectionSunAffectUnresolvedReason, type LightmapSectionChunk,
} from "../../src/scene/world/lighting/tileLightmapSections";
import type { WorldEnvironmentSample } from "../../src/scene/world/worldTimeOfDay";
import { levelInfoRecord, physicsVolumeRecord } from "../support/fogWorkedCaseFixture";
import { inThreadLightmapRebuild, planSectionsWithoutComposition } from "../support/lightmapRebuildFixture";
import { swatchTexturePng, syntheticSwatchProgram, textureImageFor } from "../support/materialProgramFixture";
import { replaceArray, tileLightingArrays, tileLightingModel, tileLightingPayload, tileLightingRecordsDocument, withoutArray } from "../support/tileLightingFixture";
import type { TypedPayloadFixtureArray } from "../support/typedPayloadFixture";
import { db33SkyZoneLensFlareSlots } from "../support/sunLensFlareSlotFixture";

const sections: NativeBspSection[] = [
  { primitive: 0, material: "Synthetic.Lit", unlit: false, lightmap: 0, nativeRenderSection: 0, translucent: false, water: false },
  { primitive: 1, material: "Synthetic.Indoor", unlit: false, lightmap: 1, nativeRenderSection: 1, translucent: false, water: false },
  { primitive: 2, material: "Synthetic.Unlit", unlit: true, lightmap: null, nativeRenderSection: 2, translucent: false, water: false },
];
const nodeRanges: NativeBspNodeRange[] = [
  { node: 10, primitive: 0, firstIndex: 0, indexCount: 6 }, { node: 11, primitive: 1, firstIndex: 0, indexCount: 3 },
  { node: 12, primitive: 2, firstIndex: 0, indexCount: 3 },
];
const primitiveIndices = [[0, 1, 2, 0, 2, 3], [0, 1, 2], [0, 1, 2]];
const primitiveVertexCounts = [4, 3, 3];
const scenes: Scene[] = [];

function environmentAtHour(hour: number): WorldEnvironmentSample {
  return { hour, hourSource: "server-time", oldType: 0, targetType: 0, weight: 0 };
}

function decoded(arrays: readonly TypedPayloadFixtureArray[]) {
  const payload = tileLightingPayload(arrays);
  return decodeTileLighting(payload.assetRecord, payload.payloadBytes);
}

function swatchLoadedMaterial(): LoadedNativeMaterial {
  const swatchImage = textureImageFor(swatchTexturePng());
  const program = parseMaterialProgram(JSON.parse(JSON.stringify(syntheticSwatchProgram(swatchImage))));
  return { materialId: "ef".repeat(32), program, plan: compileMaterialStagePlan(program),
    texturePixels: new Map([[swatchImage.sha256, { width: 4, height: 4, rgba: new Uint8Array(64).fill(255) }]]), textureMipChains: new Map() };
}

function convertedMeshes(scene: Scene, materialId: string): Mesh[] {
  return sections.map((section, primitive) => {
    const mesh = new Mesh(section.material, scene);
    const positions = Array.from({ length: primitiveVertexCounts[primitive]! * 3 }, (_, index) => index);
    Object.assign(new VertexData(), { positions, indices: primitiveIndices[primitive], uvs: new Array(primitiveVertexCounts[primitive]! * 2).fill(0) }).applyToMesh(mesh);
    mesh.material = new Material(`${section.material} converted`, scene);
    mesh.material.metadata = primitive === 2 ? null : { gltf: { extras: { nativeMaterialProgram: { directory: `native-materials/${materialId}`, programSha256: materialId } } } };
    return mesh;
  });
}

function plainChunk(ranges: readonly NativeBspNodeRange[] = nodeRanges): LightmapSectionChunk {
  return { chunkId: "chunk-0-0", chunkOrdinal: 0, sections, nodeRanges: ranges, primitiveVertexCount: primitive => primitiveVertexCounts[primitive]!,
    primitiveIndices: primitive => primitiveIndices[primitive]! };
}

afterEach(() => {
  for (const scene of scenes.splice(0)) {
    const engine = scene.getEngine();
    scene.dispose();
    engine.dispose();
  }
});

describe("decodeTileLighting", () => {
  it("reads the lightmap pages, node ranges and zones of a lighting payload", () => {
    const model = tileLightingModel();
    expect(model).toMatchObject({ textureCount: 2, sourceSha256: "0123456789abcdef".repeat(4) });
    expect(model.pages).toHaveLength(9);
    expect(model.pages[3]).toEqual({ texture: 0, slot: 3, slotCount: 8, levels: model.pages[3]!.levels });
    expect(model.pages[3]!.levels.map(level => [level.edge, level.texels.length])).toEqual([[8, 32], [4, 8]]);
    expect(model.nodeRanges.map(range => [range.node, range.texture, range.lightmapCoordinates.length])).toEqual([[10, 0, 8], [11, 1, 6], [12, -1, 0]]);
    const unstagedBlendTime = { status: "unstaged", reason: "fog-zone-blend-time-unstaged" };
    const clearUnstaged = (zoneIndex: number) => ({ status: "unresolved", reason: `lighting-zone-fog-unresolved:${zoneIndex}:bClearToFogColor` });
    expect(model.records.zones).toEqual([
      { zoneIndex: 0, fog: null, distanceFogAlpha: null, unresolvedReason: "lighting-zone-fog-unresolved:0:bDistanceFog", distanceFogBlendTime: unstagedBlendTime,
        clearToFogColour: clearUnstaged(0), sunLensFlareSlots: null },
      { zoneIndex: 1, unresolvedReason: null, distanceFogBlendTime: unstagedBlendTime, distanceFogAlpha: 0, clearToFogColour: clearUnstaged(1),
        fog: { distanceFog: true, terrainZone: false, fog: { colourBytes: [95, 112, 116], startSourceUnits: 100, endSourceUnits: 20000 } }, sunLensFlareSlots: null },
      { zoneIndex: 2, unresolvedReason: null, fog: { distanceFog: false, terrainZone: false, fog: null }, distanceFogAlpha: null, distanceFogBlendTime: unstagedBlendTime,
        clearToFogColour: clearUnstaged(2), sunLensFlareSlots: null },
      { zoneIndex: 3, unresolvedReason: null, fog: { distanceFog: true, terrainZone: true, fog: null }, distanceFogAlpha: null, distanceFogBlendTime: unstagedBlendTime,
        clearToFogColour: clearUnstaged(3), sunLensFlareSlots: { status: "resolved", slots: db33SkyZoneLensFlareSlots } },
    ]);
    expect(model.records.physicsVolumes.volumes.map(volume => [volume.exportIndex, volume.object, volume.status])).toEqual([[8, "20_21.WaterVolume8", "resolved"],
      [9, "20_21.PhysicsVolume9", "resolved"]]);
    expect(model.records.physicsVolumes.levelDefault).toEqual({ status: "unresolved", cause: "level-info-count-0" });
    expect(model.records.fogInfos.map(fogInfo => [fogInfo.exportIndex, fogInfo.unresolvedReason, fogInfo.record?.fogRanges.length])).toEqual([[9236, null, 5]]);
  });

  it("refuses schema 3 records, whose physicsVolumes carry no levelActorSlot or octreeBox", () => {
    expect(() => decoded(tileLightingArrays({ ...tileLightingRecordsDocument(), schemaVersion: 3 }))).toThrow(/must be native-tile-lighting-records schema 4/);
  });

  it("decodes each physics volume's fog route and volume query fields, with ue-zero as false, 0 and no brush, and the spawned default", () => {
    const records = { ...tileLightingRecordsDocument(), physicsVolumes: [physicsVolumeRecord(375, "20_20.WaterVolume14", { Priority: -5, Location: { X: 4623.8, Y: 70335.93, Z: -3792 } }),
      physicsVolumeRecord(13247, "20_20.PhysicsVolume0", { bDistanceFog: null, DistanceFogColor: null, DistanceFogStart: null, DistanceFogEnd: null, bL2WaterVolume: null,
        Brush: null, bDeleteMe: true, Priority: -1000000 }, null, { decision: "declared-none", nodeCount: 0, octreeBox: null })] };
    const { volumes, spawnedDefault } = decoded(tileLightingArrays(records)).records.physicsVolumes;
    expect(volumes[0]).toEqual({ exportIndex: 375, object: "20_20.WaterVolume14", levelActorSlot: 375, octreeBox: null, status: "resolved",
      fog: { distanceFog: true, useDistanceFogColour: false, waterVolume: true, tuple: { colourBgra: [128, 64, 32, 64], startSourceUnits: 8, endSourceUnits: 2000 } },
      query: { priority: -5, deleteMe: false, hasBrush: true, collideActors: true, blockNonZeroExtentTraces: true,
        location: { x: Math.fround(4623.8), y: Math.fround(70335.93), z: -3792 }, collisionRadius: 22, collisionHeight: 22 } });
    expect(volumes[1]).toMatchObject({ levelActorSlot: null, octreeBox: null, fog: { distanceFog: false, waterVolume: false, tuple: { colourBgra: [0, 0, 0, 0], startSourceUnits: 0, endSourceUnits: 0 } },
      query: { priority: -1000000, deleteMe: true, hasBrush: false } });
    expect(spawnedDefault).toEqual({ status: "resolved", priority: -1000000,
      fog: { distanceFog: false, useDistanceFogColour: false, waterVolume: false, tuple: { colourBgra: [0, 0, 0, 0], startSourceUnits: 0, endSourceUnits: 0 } } });
  });

  it("resolves the level default from the one LevelInfo PhysicsVolume: null or a bDeleteMe record spawns, a live record is cached, anything else is unresolved", () => {
    const water = physicsVolumeRecord(375, "20_20.WaterVolume14"), deleted = physicsVolumeRecord(13247, "20_20.PhysicsVolume0", { bDeleteMe: true }, null);
    const unresolvedPriority = { ...physicsVolumeRecord(3, "20_21.PhysicsVolume4"), fields: physicsVolumeRecord(3, "20_21.PhysicsVolume4").fields
      .map(field => field.field === "Priority" ? { ...field, provenance: "unresolved" } : field) };
    const levelDefaultOf = (levelInfos: readonly unknown[]) => decoded(tileLightingArrays({ ...tileLightingRecordsDocument(), levelInfos,
      physicsVolumes: [water, deleted, unresolvedPriority] })).records.physicsVolumes.levelDefault;
    expect(levelDefaultOf([levelInfoRecord(null)])).toEqual({ status: "spawned" });
    expect(levelDefaultOf([levelInfoRecord("20_20.PhysicsVolume0")])).toEqual({ status: "spawned" });
    expect(levelDefaultOf([levelInfoRecord("20_20.WaterVolume14")])).toEqual({ status: "cached", exportIndex: 375 });
    expect(levelDefaultOf([levelInfoRecord("20_20.PhysicsVolume7")])).toEqual({ status: "unresolved", cause: "record-missing" });
    expect(levelDefaultOf([levelInfoRecord("20_21.PhysicsVolume4")])).toEqual({ status: "unresolved", cause: "field:Priority" });
    expect(levelDefaultOf([levelInfoRecord(null), levelInfoRecord(null)])).toEqual({ status: "unresolved", cause: "level-info-count-2" });
    expect(levelDefaultOf([{ ...levelInfoRecord(null), fields: [] }])).toEqual({ status: "unresolved", cause: "physics-volume-unresolved" });
  });

  it.each([
    ["a missing levelInfos list", (records: Record<string, unknown>) => { delete records.levelInfos; }, /need zones, fogInfos, physicsVolumes and levelInfos lists/],
    ["a missing physicsVolumes list", (records: Record<string, unknown>) => { delete records.physicsVolumes; }, /need zones, fogInfos, physicsVolumes and levelInfos lists/],
    ["a record without levelActorSlot", (records: Record<string, unknown>) => {
      const { levelActorSlot: _levelActorSlot, ...withoutSlot } = physicsVolumeRecord(8, "W");
      records.physicsVolumes = [withoutSlot];
    }, /physicsVolumes\[0\] has no levelActorSlot/],
    ["a negative levelActorSlot", (records: Record<string, unknown>) => { records.physicsVolumes = [physicsVolumeRecord(8, "W", {}, -1)]; },
      /physicsVolumes\[0\] levelActorSlot must be null or a non-negative integer/],
    ["two records in one levelActorSlot", (records: Record<string, unknown>) => { records.physicsVolumes = [physicsVolumeRecord(8, "W", {}, 40), physicsVolumeRecord(9, "V", {}, 40)]; },
      /two physicsVolumes share a levelActorSlot/],
    ["a record without its vols join", (records: Record<string, unknown>) => {
      const { vols: _vols, ...withoutVols } = physicsVolumeRecord(8, "W");
      records.physicsVolumes = [withoutVols];
    }, /physicsVolumes\[0\] has no vols join/],
    ["a vols join without octreeBox", (records: Record<string, unknown>) => { records.physicsVolumes = [{ ...physicsVolumeRecord(8, "W"), vols: { decision: "declared-none", nodeCount: 6 } }]; },
      /physicsVolumes\[0\].vols has no octreeBox/],
    ["an octreeBox of five bounds", (records: Record<string, unknown>) => {
      records.physicsVolumes = [physicsVolumeRecord(8, "W", {}, 8, { decision: "declared-none", nodeCount: 6, octreeBox: [0, 0, 0, 1, 1] })];
    }, /physicsVolumes\[0\].vols.octreeBox must be null or six finite numbers/],
    ["an octreeBox whose minimum exceeds its maximum", (records: Record<string, unknown>) => {
      records.physicsVolumes = [physicsVolumeRecord(8, "W", {}, 8, { decision: "declared-none", nodeCount: 6, octreeBox: [2, 0, 0, 1, 1, 1] })];
    }, /physicsVolumes\[0\].vols.octreeBox minimum exceeds its maximum/],
    ["a Priority outside int32", (records: Record<string, unknown>) => { records.physicsVolumes = [physicsVolumeRecord(8, "W", { Priority: 2 ** 31 })]; },
      /physicsVolumes\[0\].Priority is not an int32/],
    ["a colour channel outside a byte", (records: Record<string, unknown>) => { records.physicsVolumes = [physicsVolumeRecord(8, "W", { DistanceFogColor: { R: 256, G: 0, B: 0, A: 0 } })]; },
      /DistanceFogColor channels must be bytes/],
    ["a flag that is not a boolean", (records: Record<string, unknown>) => { records.physicsVolumes = [physicsVolumeRecord(8, "W", { bCollideActors: 1 })]; },
      /physicsVolumes\[0\].bCollideActors is not a boolean/],
    ["a Brush that is not an object reference", (records: Record<string, unknown>) => { records.physicsVolumes = [physicsVolumeRecord(8, "W", { Brush: "Model1" })]; },
      /physicsVolumes\[0\].Brush is not an object reference/],
    ["two records of one export", (records: Record<string, unknown>) => { records.physicsVolumes = [physicsVolumeRecord(8, "W"), physicsVolumeRecord(8, "V")]; },
      /two physicsVolumes share an exportIndex/],
    ["a spawned default without its priority rule", (records: Record<string, unknown>) => { records.spawnedDefaultPhysicsVolume = { fields: [], priority: { value: -1000000 } }; },
      /spawnedDefaultPhysicsVolume.priority is not an int32 with its rule/],
  ])("refuses %s", (_label, change, message) => {
    const records: Record<string, unknown> = { ...tileLightingRecordsDocument() };
    change(records);
    expect(() => decoded(tileLightingArrays(records))).toThrow(message);
  });

  it("names a record whose field is unresolved and refuses schema 1 records with their waterVolumes list", () => {
    const record = physicsVolumeRecord(8, "20_21.WaterVolume8");
    const unresolved = { ...record, fields: record.fields.map(field => field.field === "CollisionHeight" ? { ...field, provenance: "unresolved", value: null } : field) };
    expect(decoded(tileLightingArrays({ ...tileLightingRecordsDocument(), physicsVolumes: [unresolved] })).records.physicsVolumes.volumes)
      .toEqual([{ exportIndex: 8, object: "20_21.WaterVolume8", levelActorSlot: 8, octreeBox: null, status: "unresolved", unresolvedField: "CollisionHeight" }]);
    const withoutPhysicsVolumes = Object.fromEntries(Object.entries(tileLightingRecordsDocument()).filter(([key]) => key !== "physicsVolumes"));
    expect(() => decoded(tileLightingArrays({ ...withoutPhysicsVolumes, schemaVersion: 1, waterVolumes: [{ exportIndex: 8 }] })))
      .toThrow(/must be native-tile-lighting-records schema 4/);
  });

  it("refuses page counts that disagree with the page arrays", () => {
    expect(() => decoded(replaceArray(tileLightingArrays(), "LMPG.slot", [0, 1, 2, 3, 4, 5, 6, 7]))).toThrow(/LMPG.slot holds 8 values; the counts need 9/);
    expect(() => decoded(replaceArray(tileLightingArrays(), "LMTX.pageStart", [0, 8, 10]))).toThrow(/LMTX.pageStart must hold 3 starts from 0 to 9/);
    expect(() => decoded(replaceArray(tileLightingArrays(), "LMPG.slotCount", [8, 8, 8, 8, 8, 8, 8, 4, 1]))).toThrow(/page 7 is slot 7 of 4/);
    const mipEdge = tileLightingArrays().find(array => array.name === "LMPG.mipEdge")!.values.map((edge, index) => index === 0 ? 16 : edge);
    expect(() => decoded(replaceArray(tileLightingArrays(), "LMPG.mipEdge", mipEdge))).toThrow(/page 0 mip 0 DXT1 bytes holds 32 values; the counts need 128/);
  });

  it("refuses a lightmap page whose second level does not halve its first", () => {
    const mipEdge = tileLightingArrays().find(array => array.name === "LMPG.mipEdge")!.values.map((edge, index) => index === 1 ? 8 : edge);
    const texelStart = mipEdge.map(dxt1ByteCount).reduce<number[]>((starts, size) => [...starts, starts.at(-1)! + size], [0]);
    const arrays = replaceArray(replaceArray(replaceArray(tileLightingArrays(), "LMPG.mipEdge", mipEdge), "LMPG.texelStart", texelStart),
      "LMPG.texels", new Array<number>(texelStart.at(-1)!).fill(0));
    expect(() => decoded(arrays)).toThrow(/page 0 mip 1 edge 8 is not half of its mip 0 edge 8/);
  });

  it("refuses lightmap coordinate counts that disagree with the node ranges", () => {
    expect(() => decoded(replaceArray(tileLightingArrays(), "LMNR.uvStart", [0, 4, 7, 8]))).toThrow(/LMNR.uvStart must hold 4 starts from 0 to 7/);
    expect(() => decoded(replaceArray(tileLightingArrays(), "LMNR.uvStart", [0, 4, 4, 7]))).toThrow(/node 11 has lightmap texture 1 and 0 lightmap coordinates/);
    expect(() => decoded(replaceArray(tileLightingArrays(), "LMNR.texture", [0, 2, -1]))).toThrow(/LMNR.texture\[1\] = 2 is not a lightmap texture of the 2/);
  });

  it("refuses units other than source", () => {
    const payload = tileLightingPayload();
    expect(() => decodeTileLighting({ ...payload.assetRecord, units: "metres" }, payload.payloadBytes)).toThrow(/units must be "source"/);
  });
});

describe("lightmap pages by hour", () => {
  it("offsets the texture's first page by the model slot of the hour", () => {
    const model = tileLightingModel();
    expect(lightmapPageAtHour(model, 0, 1, true)).not.toBe(lightmapPageAtHour(model, 0, 13, true));
    expect(lightmapPageAtHour(model, 1, 13, false)).toBe(8);
  });

  it("decodes DXT1 blocks with the four-colour and the transparent three-colour palette", () => {
    const fourColour = decodeDxt1Texels(new Uint8Array([0x00, 0xf8, 0x1f, 0x00, 0b11100100, 0, 0, 0]), 4);
    expect(Array.from(fourColour.subarray(0, 16))).toEqual([255, 0, 0, 255, 0, 0, 255, 255, 170, 0, 85, 255, 85, 0, 170, 255]);
    const threeColour = decodeDxt1Texels(new Uint8Array([0x1f, 0x00, 0x00, 0xf8, 0b11100100, 0, 0, 0]), 4);
    expect(Array.from(threeColour.subarray(8, 16))).toEqual([127, 0, 127, 255, 0, 0, 0, 0]);
    expect(() => decodeDxt1Texels(new Uint8Array(7), 4)).toThrow(/needs 8 bytes/);
  });
});

describe("planLightmapSections", () => {
  it("places each node range's lightmap coordinates on its own vertices and leaves unlit sections unlit", () => {
    const [sunAffected, sheltered, unlit] = planSectionsWithoutComposition(tileLightingModel(), [plainChunk()]);
    expect(sunAffected).toMatchObject({ kind: "lightmapped", lightmapTexture: 0, nativeRenderSection: 0, sunAffectedNodes: [10] });
    expect(Array.from(sunAffected?.kind === "lightmapped" ? sunAffected.lightmapCoordinates : [])).toEqual([0.25, 0.5, 0.75, 0.5, 0.75, 0.75, 0.25, 0.75]);
    expect(sheltered).toMatchObject({ kind: "lightmapped", lightmapTexture: 1, nativeRenderSection: 1, sunAffectedNodes: [] });
    expect(unlit).toEqual({ kind: "unlit", chunkId: "chunk-0-0", primitive: 2, reason: "section-unlit", nativeRenderSection: 2,
      sunAffect: { status: "placed", sunAffectedNodes: [], nodeCount: 1, nodeIndexRanges: [{ node: 12, firstIndex: 0, indexCount: 3, sunAffected: false }] } });
  });

  it("lists the index range and sun affect of each node range for the per-node BSPAmbient wrapper, on unlit sections too", () => {
    const allSun = decoded(replaceArray(tileLightingArrays(), "LMNR.sunAffect", [1, 0, 1]));
    const [sunAffected, sheltered, unlit] = planSectionsWithoutComposition(allSun, [plainChunk()]);
    expect([sunAffected, sheltered].map(plan => (plan?.kind === "lightmapped" ? plan.nodeIndexRanges : null))).toEqual([
      [{ node: 10, firstIndex: 0, indexCount: 6, sunAffected: true }], [{ node: 11, firstIndex: 0, indexCount: 3, sunAffected: false }]]);
    expect(unlit).toMatchObject({ kind: "unlit", sunAffect: { status: "placed", sunAffectedNodes: [12], nodeCount: 1,
      nodeIndexRanges: [{ node: 12, firstIndex: 0, indexCount: 3, sunAffected: true }] } });
  });

  it("lists the sun-affected nodes of each section from the LMNR row of each node range", () => {
    const swapped = decoded(replaceArray(tileLightingArrays(), "LMNR.sunAffect", [0, 1, 0]));
    const [first, second] = planSectionsWithoutComposition(swapped, [plainChunk()]);
    expect([first, second].map(plan => plan?.kind === "lightmapped" ? plan.sunAffectedNodes : null)).toEqual([[], [11]]);
  });

  it.each<[string, () => TileLightingModel, LightmapSectionChunk, string]>([
    ["a section with a node range whose sun affect is unresolved",
      () => decoded(replaceArray(tileLightingArrays(), "LMNR.sunAffect", [-1, 0, 0])), plainChunk(), sectionSunAffectUnresolvedReason],
    ["a payload converted before LMNR.sunAffect", () => decoded(withoutArray(tileLightingArrays(), "LMNR.sunAffect")), plainChunk(),
      "hourly-lighting-input-unstaged:LMNR.sunAffect"],
    ["a payload converted before the page footer", () => decoded(withoutArray(tileLightingArrays(), "LMPG.compressedRevision")), plainChunk(),
      "hourly-lighting-input-unstaged:LMPG.compressedRevision"],
    ["a page whose revision differs from its compressed revision",
      () => decoded(replaceArray(tileLightingArrays(), "LMPG.compressedRevision", [3, 3, 4, 3, 3, 3, 3, 3, 3])), plainChunk(), "bsp-live-cache-state"],
  ])("turns %s into a named gap instead of a lightmap", (_, model, chunk, reason) => {
    expect(planSectionsWithoutComposition(model(), [chunk])[0]).toMatchObject({ kind: "gap", reason });
  });

  it("names a node range the lighting resource holds differently from the chunk BSP", () => {
    const shifted = nodeRanges.map(range => range.node === 10 ? { ...range, indexCount: 3 } : range);
    expect(planSectionsWithoutComposition(tileLightingModel(), [plainChunk(shifted)])[0]).toMatchObject({ kind: "gap", reason: "lighting-node-range-unmapped:10" });
  });
});

describe("bindTileLighting", () => {
  it("gives every BSP section a native material whose lightmap page follows its section lightmap texture and the hour", async () => {
    const scene = new Scene(new NullEngine());
    scenes.push(scene);
    const loaded = swatchLoadedMaterial();
    const meshes = convertedMeshes(scene, loaded.materialId);
    const chunk: TileLightingBspChunk = { chunkId: "chunk-0-0", chunkOrdinal: 0, sections, nodeRanges, meshes };
    let environment = environmentAtHour(1);
    const binding = bindTileLighting({ scene, model: tileLightingModel(), environment: () => environment,
      levelSeconds: () => 0, fog: () => FOG_DISABLED, visibility: null, bspAmbient: () => hourlyEnvironmentAt(13).bspAmbient, sceneCull: () => null, loadProgram: async () => loaded,
      ...inThreadLightmapRebuild() });
    await binding.addChunk(chunk);
    const pagesAtOne = binding.inspection().sections.map(section => section.page);
    expect(binding.inspection().sections.map(section => section.status)).toEqual(["library-compiled", "library-compiled", "program-unconverted"]);
    expect(meshes[0]!.material!.getClassName()).toBe("ShaderMaterial");
    expect(meshes[0]!.getVerticesData("uv2")).toEqual(new Float32Array([0.25, 0.5, 0.75, 0.5, 0.75, 0.75, 0.25, 0.75]));
    expect(meshes[2]!.material!.name).toBe("Synthetic.Unlit converted");
    environment = environmentAtHour(13);
    scene.onBeforeRenderObservable.notifyObservers(scene);
    const pagesAtThirteen = binding.inspection().sections.map(section => section.page);
    expect(pagesAtOne).toEqual([0, 8, null]);
    expect(pagesAtThirteen).toEqual([4, 8, null]);
    expect(binding.inspection().textureSlots).toEqual([{ texture: 0, childCount: 8, sunAffectedSlot: 4 }, { texture: 1, childCount: 1, sunAffectedSlot: 0 }]);
    expect(binding.inspection()).toMatchObject({ sunAffectedSectionCount: 1, lightmapUploads: { compressedChild: { format: "rgba8-mip0-cpu-decoded", reason: TEXTURE_COMPRESSION_BC_UNAVAILABLE_REASON } } });
    expect(binding.inspection().sections.map(section => [section.sunAffect, section.colourOperation?.operation ?? null, section.reasons])).toEqual([
      [true, "global-modulation", ["bsp-global-modulation-static-trace"]],
      [false, "global-modulation", ["bsp-global-modulation-static-trace"]], [null, null, ["section-unlit"]]]);
    expect(binding.inspection().sections.map(section => [section.sunNodes, section.nodeSets.map(set => [set.sunZone, set.sunZoneAmbient]), section.nativeRenderSection]))
      .toEqual([["every-node", [[true, true]], 0], ["no-node", [[false, false]], 1], [null, [], 2]]);
    expect(binding.inspection().sections.map(section => [section.nodeCount, section.sunAffectedNodeCount, section.sectionPolyFlags]))
      .toEqual([[1, 1, 0], [1, 0, 0], [1, 0, 0]]);
    expect(binding.inspection().wrappedSunNodesInFrame).toBe(1);
    expect(binding.inspection().lightmapHourGap).toBeNull();
    const boundLightmapPages = () => meshes[0]!.material!.getActiveTextures().map(texture => texture.name).filter(name => name.startsWith("Tile lightmap page"));
    expect(boundLightmapPages()).toEqual(["Tile lightmap page 4"]);
    environment = environmentAtHour(25);
    expect(() => scene.onBeforeRenderObservable.notifyObservers(scene)).not.toThrow();
    expect(binding.inspection()).toMatchObject({ lightmapHourGap: "lightmap-hour-outside-day:25" });
    expect(binding.inspection().sections.map(section => section.page)).toEqual([null, null, null]);
    expect(boundLightmapPages()).toEqual(["Tile lightmap page 4"]);
    expect(binding.inspection().sections[0]!.hourPages).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    const boundMaterial = meshes[0]!.material!;
    binding.removeChunk("chunk-0-0");
    expect(binding.inspection()).toMatchObject({ sectionCount: 0, lightmappedSectionCount: 0, sections: [] });
    expect(scene.materials.includes(boundMaterial)).toBe(false);
    for (const [primitive, mesh] of meshes.entries()) {
      if (primitive === 2) continue;
      mesh.material = new Material(`${sections[primitive]!.material} converted again`, scene);
      mesh.material.metadata = { gltf: { extras: { nativeMaterialProgram: { directory: `native-materials/${loaded.materialId}`, programSha256: loaded.materialId } } } };
    }
    await binding.addChunk(chunk);
    expect(binding.inspection()).toMatchObject({ sectionCount: 3, lightmappedSectionCount: 2 });
    expect(meshes[0]!.material!.getClassName()).toBe("ShaderMaterial");
    binding.dispose();
  });

  it("uploads both original BC1 levels of a compressed lightmap page clamped, trilinear and with anisotropy 1 when the device has BC", async () => {
    const engine = new NullEngine();
    (engine.getCaps() as { s3tc?: unknown }).s3tc = {};
    const uploads: [number, number, number, number][] = [];
    vi.spyOn(engine, "_uploadCompressedDataToTextureDirectly").mockImplementation((_texture, format, width, _height, data, _face, level) => {
      uploads.push([format, width, data.byteLength, level ?? 0]);
    });
    const scene = new Scene(engine);
    scenes.push(scene);
    const loaded = swatchLoadedMaterial();
    const meshes = convertedMeshes(scene, loaded.materialId);
    const model = tileLightingModel();
    const binding = bindTileLighting({ scene, model, environment: () => environmentAtHour(13),
      levelSeconds: () => 0, fog: () => FOG_DISABLED, visibility: null, bspAmbient: () => hourlyEnvironmentAt(13).bspAmbient, sceneCull: () => null, loadProgram: async () => loaded,
      ...inThreadLightmapRebuild() });
    await binding.addChunk({ chunkId: "chunk-0-0", chunkOrdinal: 0, sections, nodeRanges, meshes });
    const lightmap = meshes[0]!.material!.getActiveTextures().find(texture => texture.name === "Tile lightmap page 4")!;
    expect(uploads.slice(0, 2)).toEqual(model.pages[4]!.levels.map((level, levelIndex) =>
      [Constants.TEXTUREFORMAT_COMPRESSED_RGBA_S3TC_DXT1, level.edge, level.texels.length, levelIndex]));
    expect(inspectNativeSampler(lightmap)).toEqual({ texture: "Tile lightmap page 4", levelCount: 2, samplingMode: Texture.TRILINEAR_SAMPLINGMODE,
      anisotropicFilteringLevel: liveBoundStage(liveLightmapTexture).maxAnisotropy, wrapU: Texture.CLAMP_ADDRESSMODE, wrapV: Texture.CLAMP_ADDRESSMODE });
    expect(liveBoundStage(liveLightmapTexture).levelCount).toBe(model.pages[4]!.levels.length);
    expect(binding.inspection().lightmapUploads.compressedChild).toEqual({ format: "bc1-native-levels", reason: null });
    binding.dispose();
  });

  it("takes D3DTOP_MODULATE for a ColorModifier root and the static-trace global opcode 5 otherwise", () => {
    const swatchImage = textureImageFor(swatchTexturePng());
    const program = parseMaterialProgram(JSON.parse(JSON.stringify(syntheticSwatchProgram(swatchImage))));
    const loaded: LoadedNativeMaterial = { materialId: "ef".repeat(32), program, plan: compileMaterialStagePlan(program), texturePixels: new Map(), textureMipChains: new Map() };
    const colourModifierRoot: LoadedNativeMaterial = { ...loaded, program: { ...program,
      nodes: program.nodes.map(node => node.id === program.root ? { ...node, class: "Engine.ColorModifier" } : node) } };
    expect(bspStageColourOperation(colourModifierRoot)).toEqual({ operation: "modulate", opcode: 4 });
    expect(bspStageColourOperation(loaded)).toMatchObject({ operation: "global-modulation", opcode: 5, status: "static-trace", reason: "bsp-global-modulation-static-trace" });
  });

  it("binds no material for a chunk removed while its program loads and keeps no sections for it", async () => {
    const scene = new Scene(new NullEngine());
    scenes.push(scene);
    const meshes = sections.map((section, primitive) => {
      const mesh = new Mesh(section.material, scene);
      Object.assign(new VertexData(), { positions: Array.from({ length: primitiveVertexCounts[primitive]! * 3 }, (_, index) => index), indices: primitiveIndices[primitive] })
        .applyToMesh(mesh);
      mesh.material = new Material(`${section.material} converted`, scene);
      mesh.material.metadata = { gltf: { extras: { nativeMaterialProgram: { directory: `native-materials/${"ab".repeat(32)}`, programSha256: "ab".repeat(32) } } } };
      return mesh;
    });
    const originalMaterials = meshes.map(mesh => mesh.material);
    let releaseProgram: (() => void) | null = null;
    const binding = bindTileLighting({ scene, model: tileLightingModel(),
      environment: () => environmentAtHour(1), levelSeconds: () => 0, fog: () => FOG_DISABLED, visibility: null, bspAmbient: () => hourlyEnvironmentAt(1).bspAmbient, sceneCull: () => null,
      loadProgram: (_materialId, signal) => new Promise((_resolve, reject) => { releaseProgram = () => reject(signal.reason); }), ...inThreadLightmapRebuild() });
    const adding = binding.addChunk({ chunkId: "chunk-0-0", chunkOrdinal: 0, sections, nodeRanges, meshes });
    await vi.waitFor(() => expect(releaseProgram).not.toBeNull());
    binding.removeChunk("chunk-0-0");
    releaseProgram!();
    await expect(adding).rejects.toThrow();
    expect(meshes.map(mesh => mesh.material)).toEqual(originalMaterials);
    expect(binding.inspection().sections).toEqual([]);
    binding.dispose();
  });
});
