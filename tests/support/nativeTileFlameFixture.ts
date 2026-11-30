import { deflateSync } from "node:zlib";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { Scene } from "@babylonjs/core/scene";
import { crc32, sha256 } from "../../src/assets/package/readAssetPackage";
import type { NativeModelInstance } from "../../src/scene/world/nativeModelPlacements";
import type { NativeTileChunkPlacement } from "../../src/scene/world/nativeTileChunkManifest";
import { nativeFlameModelId, nativeFlameSlotRoots, nativeFlameSourceMesh } from "../../src/scene/world/nativeTileFlamePlan";
import { parseNativeTileManifest, type NativeTileManifest } from "../../src/scene/world/nativeTileManifest";
import { fixtureGlb, storedPackage } from "../fixtures/assetPackageFixture";

const flameTexturePrefix = "FX_E_T.Flameset.";

function minimalRgbaPng(pixel: readonly [number, number, number, number]): Uint8Array<ArrayBuffer> {
  const header = new Uint8Array(13), headerView = new DataView(header.buffer);
  headerView.setUint32(0, 1); headerView.setUint32(4, 1); header[8] = 8; header[9] = 6;
  const chunks = [["IHDR", header], ["IDAT", new Uint8Array(deflateSync(Uint8Array.from([0, ...pixel])))], ["IEND", new Uint8Array()]] as const;
  const bytes = new Uint8Array(8 + chunks.reduce((sum, [, payload]) => sum + payload.length + 12, 0));
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10]);
  const view = new DataView(bytes.buffer);
  let offset = 8;
  for (const [tag, payload] of chunks) {
    view.setUint32(offset, payload.length);
    bytes.set(new TextEncoder().encode(tag), offset + 4);
    bytes.set(payload, offset + 8);
    view.setUint32(offset + payload.length + 8, crc32(bytes.subarray(offset + 4, offset + payload.length + 8)));
    offset += payload.length + 12;
  }
  return bytes;
}

function programFieldEntry(field: string, value: unknown, provenance: "authored" | "class-default" | "ue-zero" = "authored") {
  return { field, declaredType: null, declaringClass: null, provenance, status: "typed", value };
}

function inactiveShaderFields() {
  return [
    ...["FallbackMaterial", "Opacity", "Specular", "SpecularityMask", "SelfIllumination", "SelfIlluminationMask", "Detail", "NormalMap"]
      .map(name => programFieldEntry(name, null, "ue-zero")),
    ...["Wireframe", "ModulateStaticLighting2X", "PerformLightingOnSpecularPass", "TreatAsTwoSided", "ZWrite", "AlphaTest"]
      .map(name => programFieldEntry(name, null, "ue-zero")),
    programFieldEntry("AlphaRef", null, "ue-zero"),
  ];
}

function textureNodeFields(formatOrdinal: number, extra: readonly ReturnType<typeof programFieldEntry>[] = []) {
  return [
    programFieldEntry("FallbackMaterial", null, "ue-zero"),
    programFieldEntry("Detail", null, "ue-zero"),
    programFieldEntry("bMasked", null, "ue-zero"),
    programFieldEntry("bAlphaTexture", null, "ue-zero"),
    programFieldEntry("bTwoSided", null, "ue-zero"),
    programFieldEntry("USize", 1),
    programFieldEntry("VSize", 1),
    programFieldEntry("Format", { ordinal: formatOrdinal, name: formatOrdinal === 8 ? "TEXF_DXT5" : "TEXF_DXT1" }),
    programFieldEntry("UClampMode", { ordinal: 0, name: "TC_Wrap" }, "ue-zero"),
    programFieldEntry("VClampMode", { ordinal: 0, name: "TC_Wrap" }, "ue-zero"),
    ...extra,
  ];
}

export async function servedFlameTileStore(options: { readonly includeBillboardTag?: boolean; readonly includeStaticMeshMaterials?: boolean } = {}) {
  const includeBillboardTag = options.includeBillboardTag ?? true;
  const includeStaticMeshMaterials = options.includeStaticMeshMaterials ?? true;
  const responses = new Map<string, Uint8Array<ArrayBuffer>>();
  const putJson = async (pathOf: (digest: string) => string, document: unknown) => {
    const bytes = new TextEncoder().encode(JSON.stringify(document));
    const digest = await sha256(bytes);
    const path = pathOf(digest);
    responses.set(path, new Uint8Array(bytes));
    return { path, digest, bytes: bytes.byteLength };
  };
  const provenanceDocument = {
    schemaVersion: 1,
    metadata: {
      nativeStaticMaterials: {
        meshPropertyTags: includeBillboardTag
          ? [{ name: "bUseBillBoard", type: 3, status: "decoded", value: true }]
          : [],
      },
    },
  };
  const glbBytes = fixtureGlb();
  const provenanceBytes = new TextEncoder().encode(JSON.stringify(provenanceDocument));
  const archiveManifest = {
    schemaVersion: 1, id: nativeFlameModelId, name: nativeFlameSourceMesh, kind: "model",
    source: { edition: "interlude", package: "FX_E_S", object: nativeFlameSourceMesh, sha256: "2".repeat(64) },
    model: { file: "model.glb", unit: "metre", sourceUnitsPerMetre: 100, sourceToGltf: [0.01, 0, 0, 0, 0, 0, 0.01, 0, 0, 0.01, 0, 0, 0, 0, 0, 1] },
    files: [
      { path: "model.glb", bytes: glbBytes.byteLength, sha256: await sha256(glbBytes), mime: "model/gltf-binary" },
      { path: "provenance.json", bytes: provenanceBytes.byteLength, sha256: await sha256(provenanceBytes), mime: "application/json" },
    ],
    limitations: ["Synthetic flame fixture."],
  };
  const archiveBytes = storedPackage([
    { name: "asset.json", bytes: new TextEncoder().encode(JSON.stringify(archiveManifest)) },
    { name: "model.glb", bytes: glbBytes },
    { name: "provenance.json", bytes: provenanceBytes },
  ]);
  const archiveSha256 = await sha256(archiveBytes);
  const archivePath = `/l2/${archiveSha256}/asset.l2asset`;
  responses.set(archivePath, new Uint8Array(archiveBytes));

  const frameNodes = [];
  for (let index = 0; index < 16; index += 1) {
    const pngBytes = minimalRgbaPng([191, 23, index + 1, 3]);
    const digest = await sha256(pngBytes);
    const imagePath = `/l2/native-materials/textures/${digest}/texture.png`;
    responses.set(imagePath, pngBytes);
    const frameObject = `${flameTexturePrefix}de_fire_${String(index).padStart(4, "0")}`;
    const nextObject = index < 15 ? `${flameTexturePrefix}de_fire_${String(index + 1).padStart(4, "0")}` : null;
    frameNodes.push({
      id: frameObject, class: "Engine.Texture", status: "reviewed", gapReasons: [],
      image: { path: imagePath, sha256: digest, bytes: pngBytes.byteLength },
      fields: textureNodeFields(3, [
        programFieldEntry("AnimNext", nextObject === null ? null : { node: nextObject }, nextObject === null ? "ue-zero" : "authored"),
        ...(index === 0 ? [programFieldEntry("MinFrameRate", 25), programFieldEntry("MaxFrameRate", 30), programFieldEntry("TotalFrameNum", 16)] : []),
      ]),
    });
  }
  const slotZeroProgram = await putJson(digest => `/l2/native-materials/${digest}/program.json`, {
    schemaVersion: 1, kind: "ue2-material-program", graphSha256: "a".repeat(64), root: nativeFlameSlotRoots[0], gapReasons: [],
    nodes: [
      ...frameNodes,
      {
        id: nativeFlameSlotRoots[0], class: "Engine.Shader", status: "reviewed", gapReasons: [], image: null,
        fields: [
          ...inactiveShaderFields(),
          programFieldEntry("Diffuse", { node: `${flameTexturePrefix}de_fire_0000` }),
          programFieldEntry("OutputBlending", { ordinal: 5, name: "OB_Brighten" }),
          programFieldEntry("TwoSided", true),
        ],
      },
    ],
  });

  const glowPng = minimalRgbaPng([191, 23, 54, 0]);
  const glowDigest = await sha256(glowPng);
  const glowImagePath = `/l2/native-materials/textures/${glowDigest}/texture.png`;
  responses.set(glowImagePath, glowPng);
  const slotOneProgram = await putJson(digest => `/l2/native-materials/${digest}/program.json`, {
    schemaVersion: 1, kind: "ue2-material-program", graphSha256: "b".repeat(64), root: nativeFlameSlotRoots[1], gapReasons: [],
    nodes: [
      {
        id: `${flameTexturePrefix}de_fire_glow`, class: "Engine.Texture", status: "reviewed", gapReasons: [],
        image: { path: glowImagePath, sha256: glowDigest, bytes: glowPng.byteLength },
        fields: textureNodeFields(8, [programFieldEntry("AnimNext", null, "ue-zero")]),
      },
      {
        id: `${flameTexturePrefix}FadeColor0`, class: "Engine.FadeColor", status: "reviewed", gapReasons: [], image: null,
        fields: [
          programFieldEntry("Color1", { propertyType: 10, rawHex: "151b3100", structName: "Color" }),
          programFieldEntry("Color2", { propertyType: 10, rawHex: "2e437c00", structName: "Color" }),
          programFieldEntry("ColorFadeType", { ordinal: 1, name: "FC_Sinusoidal" }),
          programFieldEntry("FadePeriod", Math.fround(0.4)),
          programFieldEntry("FadePhase", 1),
        ],
      },
      {
        id: `${flameTexturePrefix}de_fire_glow_s`, class: "Engine.Combiner", status: "reviewed", gapReasons: [], image: null,
        fields: [
          programFieldEntry("FallbackMaterial", null, "ue-zero"),
          programFieldEntry("Mask", null, "ue-zero"),
          programFieldEntry("Material1", { node: `${flameTexturePrefix}de_fire_glow` }),
          programFieldEntry("Material2", { node: `${flameTexturePrefix}FadeColor0` }),
          programFieldEntry("CombineOperation", { ordinal: 2, name: "CO_Multiply" }),
          programFieldEntry("AlphaOperation", { ordinal: 0, name: "AO_Use_Mask" }, "ue-zero"),
          programFieldEntry("Modulate2X", true),
          programFieldEntry("Modulate4X", false, "ue-zero"),
          programFieldEntry("InvertMask", false, "ue-zero"),
        ],
      },
      {
        id: nativeFlameSlotRoots[1], class: "Engine.Shader", status: "reviewed", gapReasons: [], image: null,
        fields: [
          ...inactiveShaderFields(),
          programFieldEntry("Diffuse", { node: `${flameTexturePrefix}de_fire_glow_s` }),
          programFieldEntry("OutputBlending", { ordinal: 3, name: "OB_Translucent" }),
          programFieldEntry("TwoSided", false, "ue-zero"),
        ],
      },
    ],
  });

  const staticMeshMaterials = await putJson(digest => `/l2/native-materials/static-mesh-materials-${digest}.json`, {
    kind: "native-tile-static-mesh-materials", schemaVersion: 1, tileId: "20_20", files: {},
    materials: [
      { sourceObject: nativeFlameSlotRoots[0], rootPorted: true, gapReasons: [], program: { directory: `native-materials/${slotZeroProgram.digest}`, programSha256: slotZeroProgram.digest } },
      { sourceObject: nativeFlameSlotRoots[1], rootPorted: true, gapReasons: [], program: { directory: `native-materials/${slotOneProgram.digest}`, programSha256: slotOneProgram.digest } },
    ],
  });

  const tileManifest: NativeTileManifest = parseNativeTileManifest({
    kind: "native-tile-runtime", schemaVersion: 1, tileId: "20_20", sourceMap: "maps/20_20.unr", sourceSha256: "e".repeat(64),
    frame: { terrainInfo: "20_20.TerrainInfo0", location: [16384, 81920, 0], terrainScale: [128, 128, 76] },
    anchor: { playerStart: "20_20.PlayerStart0", location: [19172, 79583, -4295] },
    chunks: ["chunk-1-1", "chunk-1-3", "chunk-2-1"].map((chunkId, index) => ({
      chunkId, manifest: `/l2/maps/${String(index + 1).repeat(64)}/native-tile-chunk-runtime/manifest.json`,
      manifestSha256: String(index + 1).repeat(64), manifestBytes: 128,
    })),
    resources: includeStaticMeshMaterials
      ? [{ kind: "static-mesh-materials", manifest: staticMeshMaterials.path, manifestSha256: staticMeshMaterials.digest, manifestBytes: staticMeshMaterials.bytes }]
      : [],
    gaps: [],
  });
  return { responses, tileManifest, flameModelArchive: { archive: archivePath, archiveSha256 }, tileManifestSha256: "f".repeat(64) };
}

export function yawPlacementMatrix(xMetres: number, yMetres: number, zMetres: number, scale: number, yawRadians: number): number[] {
  const s = Math.fround(scale);
  const cos = Math.cos(yawRadians), sin = Math.sin(yawRadians);
  return [s * cos, 0, s * sin, 0, 0, s, 0, 0, -s * sin, 0, s * cos, 0, xMetres, yMetres, zMetres, 1];
}

export function createTileFlameMaterialsPair(scene: Scene): [PBRMaterial, PBRMaterial] {
  const slotZero = new PBRMaterial("FX_E_T.Flameset.de_fire_0000", scene);
  slotZero.metadata = { gltf: { extras: { nativeSectionIndex: 0, nativeSourceReference: nativeFlameSlotRoots[0], nativeSlotProperties: { Material: { object: nativeFlameSlotRoots[0] } } } } };
  const slotOne = new PBRMaterial("UNSUPPORTED_MATERIAL_ADAPTER_SLOT_1", scene);
  slotOne.albedoColor = new Color3(1, 0, 1);
  slotOne.metadata = { gltf: { extras: { nativeRuntimeStatus: "unsupported-diagnostic", nativeSectionIndex: 1, nativeSourceReference: nativeFlameSlotRoots[1], nativeSlotProperties: { Material: { object: nativeFlameSlotRoots[1] } } } } };
  return [slotZero, slotOne];
}

export function createTileFlameInstance(
  scene: Scene, slotMaterials: readonly [PBRMaterial, PBRMaterial], actorNumber: number, matrix: readonly number[],
): NativeModelInstance<NativeTileChunkPlacement> {
  const source: NativeTileChunkPlacement = {
    id: `interlude:20_20.StaticMeshActor${actorNumber}`, modelId: nativeFlameModelId, sourceActor: `20_20.StaticMeshActor${actorNumber}`,
    exportIndex: actorNumber, sourceMesh: nativeFlameSourceMesh, matrix, materialOverrides: [], collision: {},
    vertexStreams: { status: "gap", reason: "static-mesh-vertex-streams-unstaged" },
  };
  const root = new TransformNode(source.id, scene);
  root.metadata = { nativePlacement: source };
  root.setPreTransformMatrix(Matrix.FromArray(matrix));
  root.computeWorldMatrix(true);
  root.freezeWorldMatrix();
  const inner = new TransformNode("flame-glb-root", scene);
  inner.parent = root;
  const meshes = slotMaterials.map((material, slot) => {
    const mesh = MeshBuilder.CreatePlane(`flame-slot-${actorNumber}-${slot}`, {}, scene);
    mesh.parent = inner;
    mesh.material = material;
    return mesh;
  });
  return { source, root, copy: { rootNodes: [inner], skeletons: [], animationGroups: [], dispose() { for (const mesh of meshes) mesh.dispose(); inner.dispose(); } } };
}
