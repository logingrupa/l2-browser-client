import { sha256, type AssetPackage, type AssetPackageFile } from "../../assets/package/readAssetPackage";
import { isPlainRecord } from "./nativeManifestRecordGuards";
import {
  assembleValidatedNativeFlamePlan, assertNativeFlameModelArchiveIdentity, buildValidatedNativeFlameGraph, bytesToHex,
  NativeFlameContractError, nativeFlameExpectedDefaultMaterial, nativeFlameGlowTextureObject, nativeFlameInactiveShaderFlags,
  nativeFlameInactiveShaderReferences, nativeFlameSlotRoots, nativeFlameSourceMesh, nativeFlameTextureFormats,
  readNativeFlameBillboardPropertyTag, validateNativeFlamePngHeader,
  type NativeFlameColor, type NativeFlameNodeReader, type NativeFlamePlan, type NativeFlameTexture,
} from "./nativeFlameGraphContract";

type RecordValue = Record<string, unknown>;

interface PreservedNativeFlameTexture extends NativeFlameTexture {
  readonly rawExport: AssetPackageFile;
  readonly dds: AssetPackageFile | null;
  readonly mips: readonly (AssetPackageFile & { level: number; width: number; height: number })[];
}

export interface PreservedNativeFlamePlan extends NativeFlamePlan {
  readonly graph: AssetPackageFile;
  readonly animation: { readonly frames: readonly PreservedNativeFlameTexture[]; readonly minFrameRate: number; readonly maxFrameRate: number; readonly totalFrameNum: number };
  readonly glow: PreservedNativeFlameTexture;
}

const pinnedEnginePackageSha256 = "9b04ff5cb4258e84dfa8efbdd85d9121f3bdcb5822a9a21ca69d200d05a69761";
const pinnedCorePackageSha256 = "de5f0ee0a773327bce13c96622fd3c654cff7db88b9be065d1232590c140fda0";
const pinnedTexturesPackageSha256 = "cbc082f0f042dbd57f7bd3e1410e6afa05e6b08ef40b9891efbf70e69a2db78c";
const reviewedClassDeclarations: Readonly<Record<string, readonly [string | null, string]>> = {
  "Core.Object": [null, "86ebb2596fb5cbdb473112aa72a58dff940c540bb52637491b2c5339eb800354"],
  "Engine.Material": ["Core.Object", "66372b1d6af4bf524b34a9c2edf9c60d22e5b9c0b798bc61f3f0a62f949ac059"],
  "Engine.RenderedMaterial": ["Engine.Material", "50159b639419b0510f8d299e76ba8108fb5b80ee1804fb55d8e410d4eb11c164"],
  "Engine.BitmapMaterial": ["Engine.RenderedMaterial", "5951d394edb45b30a1b0f3ca76cad36349453d8b6d7a703342ba2fbc7f7b76fa"],
  "Engine.Texture": ["Engine.BitmapMaterial", "9395a836360f669c566a65d6f3e176b20dbdcb905d12358f0bb518a292ff08e8"],
  "Engine.Shader": ["Engine.RenderedMaterial", "0775aa7613601625beb58dbf99cf912d43804634d66cc2ad37b80fcc97fa8365"],
  "Engine.Combiner": ["Engine.Material", "f250d0192483a7702de581cd6bde0d67fb70dc6e46c403bdf08559b3d1b387e4"],
  "Engine.ConstantMaterial": ["Engine.RenderedMaterial", "9c52c3744bd1b4dfb17e0a1214b7e8b5e6fb7cd1ce285254b60fa8b8b21f0a7b"],
  "Engine.FadeColor": ["Engine.ConstantMaterial", "e1dc46abe380030d9586cc0cefa74c406c2af96fbae1fcc6dbe998581296d296"],
};
function failFlameGraphIntegrity(message: string): never { throw new Error(`Native flame graph: ${message}`); }
function failFlameGraph(message: string): never { throw new NativeFlameContractError(`Native flame graph: ${message}`); }
function requireRecord(value: unknown, label: string): RecordValue { return isPlainRecord(value) ? value : failFlameGraph(`${label} must be an object.`); }
function requireList(value: unknown, limit: number, label: string): unknown[] { return Array.isArray(value) && value.length <= limit ? value : failFlameGraph(`${label} is missing or oversized.`); }
function requireNonEmptyString(value: unknown, label: string): string { return typeof value === "string" && value.length > 0 && value.length <= 512 ? value : failFlameGraph(`${label} must be a string.`); }
function requireFiniteNumber(value: unknown, label: string): number { return typeof value === "number" && Number.isFinite(value) ? value : failFlameGraph(`${label} must be finite.`); }
function requireIntegerInRange(value: unknown, low: number, high: number, label: string): number {
  const result = requireFiniteNumber(value, label);
  return Number.isSafeInteger(result) && result >= low && result <= high ? result : failFlameGraph(`${label} is out of range.`);
}
function deepEqual(left: unknown, right: unknown): boolean {
  if (Array.isArray(left) && Array.isArray(right)) return left.length === right.length && left.every((value, index) => deepEqual(value, right[index]));
  if (isPlainRecord(left) && isPlainRecord(right)) return Object.keys(left).length === Object.keys(right).length && Object.keys(left).every(key => Object.hasOwn(right, key) && deepEqual(left[key], right[key]));
  return left === right;
}
function readQualifiedReference(value: unknown, label: string): string | null {
  if (value === null || value === undefined) return null;
  return requireNonEmptyString(requireRecord(value, label).object, `${label}.object`);
}
function decodeCompactIndex(bytes: Uint8Array): number {
  if (!bytes.length || bytes.length > 5) return failFlameGraphIntegrity("invalid object index payload.");
  let value = bytes[0]! & 63, shift = 6, more = (bytes[0]! & 64) !== 0;
  for (let index = 1; index < bytes.length; index++) {
    if (!more) failFlameGraphIntegrity("object index has trailing bytes.");
    const byte = bytes[index]!; value += (byte & 127) * 2 ** shift; shift += 7; more = (byte & 128) !== 0;
  }
  if (more) failFlameGraphIntegrity("object index is truncated.");
  return bytes[0]! & 128 ? -value : value;
}

export async function prepareNativeFlameGraph(asset: AssetPackage): Promise<PreservedNativeFlamePlan> {
  assertNativeFlameModelArchiveIdentity(asset, "Native flame graph");
  if (asset.manifest.source.sha256 !== "259ed78d45a1ac4780cd3f8eb34c2907cac0e702518dc39c78d81825d6e00a98") failFlameGraphIntegrity("model source identity differs.");
  if (asset.manifest.files.length > 255 || asset.files.size !== asset.manifest.files.length) failFlameGraphIntegrity("resource inventory differs.");
  const inventory = new Map<string, AssetPackageFile>(), resources = new Map<string, Uint8Array>();
  for (const file of asset.manifest.files) {
    if (inventory.has(file.path) || !/^native-materials\/[A-Za-z0-9._/-]+$|^(?:model\.glb|provenance\.json)$/.test(file.path) || file.path.split("/").some(part => part === "." || part === ".." || !part)) failFlameGraphIntegrity("resource path is unsupported or duplicated.");
    const bytes = asset.files.get(file.path);
    if (!bytes || bytes.length !== file.bytes || await sha256(bytes) !== file.sha256) failFlameGraphIntegrity(`resource hash/length differs: ${file.path}.`);
    inventory.set(file.path, { ...file }); resources.set(file.path, bytes);
  }
  function resource(path: unknown, expected?: RecordValue): AssetPackageFile {
    const file = inventory.get(requireNonEmptyString(path, "resource path"));
    if (!file || expected && (expected.sha256 !== file.sha256 || expected.bytes !== undefined && expected.bytes !== file.bytes)) failFlameGraphIntegrity(`resource dependency differs: ${String(path)}.`);
    return file;
  }
  function descriptor(value: unknown): AssetPackageFile { const data = requireRecord(value, "resource descriptor"); return resource(data.file, data); }
  function json(path: string): RecordValue {
    const file = resource(path); if (file.bytes > 1024 * 1024) failFlameGraphIntegrity(`JSON is oversized: ${path}.`);
    let parsed: unknown;
    try { parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(resources.get(path)!)); }
    catch (error) { return failFlameGraph(`invalid JSON ${path}: ${error instanceof Error ? error.message : String(error)}`); }
    return requireRecord(parsed, path);
  }
  const graphFile = resource("native-materials/graph.json"), graph = json(graphFile.path);
  if (graph.schemaVersion !== 1 || graph.kind !== "native-material-graph" || graph.sourceMesh !== nativeFlameSourceMesh || graph.policy !== "preserve-native-graph") failFlameGraph("graph identity/schema differs.");
  const roots = requireList(graph.roots, 2, "roots");
  if (roots.length !== 2 || roots.some((value, slot) => { const root = requireRecord(value, "root"); return root.slot !== slot || root.object !== nativeFlameSlotRoots[slot]; })) failFlameGraph("root slots differ.");
  const classNames = requireList(graph.classDefinitions, 9, "class definitions");
  if (classNames.length !== 9 || new Set(classNames).size !== 9 || classNames.some(name => typeof name !== "string" || !Object.hasOwn(reviewedClassDeclarations, name))) failFlameGraph("class definitions differ.");
  const classes = new Map<string, RecordValue>(), defaults = new Map<string, RecordValue>();
  for (const name of classNames as string[]) {
    const declaration = json(`native-materials/source/classes/${name}.json`), evidence = reviewedClassDeclarations[name]!;
    const source = requireRecord(declaration.source, `${name} source`);
    if (source.packageSha256 !== (name === "Core.Object" ? pinnedCorePackageSha256 : pinnedEnginePackageSha256)
      || declaration.sourceScript !== `native-materials/source/classes/${name}.uc` || declaration.sourceScriptSha256 !== evidence[1]) {
      failFlameGraphIntegrity(`class source differs: ${name}.`);
    }
    if (declaration.schemaVersion !== 1 || declaration.object !== name || declaration.nativeSuperClass !== evidence[0]
      || source.object !== name || source.class !== "Class" || source.classObject !== "Core.Class") {
      failFlameGraph(`class source differs: ${name}.`);
    }
    resource(declaration.sourceScript, { sha256: evidence[1] });
    const raw = resource(declaration.rawExport);
    if (raw.path !== `native-materials/source/classes/${name}.bin` || raw.bytes !== source.sourceBytes || requireList(declaration.unparsed, 0, "class unparsed defaults").length) failFlameGraphIntegrity(`class export/defaults differ: ${name}.`);
    const pinnedAuthoredDefaults = name === "Engine.Material" ? { DefaultMaterial: { class: "Texture", object: nativeFlameExpectedDefaultMaterial } }
      : name === "Engine.Shader" ? { DetailScale: 8 }
      : name === "Engine.Texture" ? { DetailScale: 8, LODSet: 1, MaxColor: { A: 255, B: 255, G: 255, R: 255 }, MipZero: { A: 0, B: 64, G: 128, R: 64 } } : {};
    if (!deepEqual(declaration.properties, pinnedAuthoredDefaults)) failFlameGraph(`class authored defaults differ: ${name}.`);
    requireRecord(declaration.effectiveProperties, `${name} effective defaults`);
    classes.set(name, declaration);
  }
  function inherited(name: string): RecordValue {
    const prior = defaults.get(name); if (prior) return prior;
    const declaration = classes.get(name)!, parent = reviewedClassDeclarations[name]![0];
    const result = { ...(parent ? inherited(parent) : {}), ...requireRecord(declaration.properties, "class defaults") };
    if (!deepEqual(result, declaration.effectiveProperties)) failFlameGraphIntegrity(`class default inheritance differs: ${name}.`);
    defaults.set(name, result); return result;
  }
  for (const name of classes.keys()) inherited(name);
  const nodes = new Map<string, RecordValue>();
  for (const value of requireList(graph.nodes, 64, "nodes")) {
    const node = requireRecord(value, "node"), source = requireRecord(node.source, "node source"), name = requireNonEmptyString(source.object, "node object");
    if (nodes.has(name) || source.reference !== name || source.resolution !== "exact-qualified-object" ||
        source.packageSha256 !== (name.startsWith("Engine.") ? pinnedEnginePackageSha256 : pinnedTexturesPackageSha256)) failFlameGraphIntegrity(`node source differs: ${name}.`);
    requireIntegerInRange(source.exportIndex, 1, Number.MAX_SAFE_INTEGER, "source export index");
    if (node.classDefinition === undefined ? name !== "Engine.Palette135" || source.classObject !== "Engine.Palette" : !classes.has(String(node.classDefinition)) || node.classDefinition !== source.classObject) failFlameGraph(`node class differs: ${name}.`);
    const raw = descriptor(node.rawExport);
    if (raw.bytes !== source.sourceBytes) failFlameGraphIntegrity(`node export length differs: ${name}.`);
    const properties = requireRecord(node.properties, `${name} properties`), tags = requireList(node.propertyTags, 128, "property tags"), seen = new Set<string>();
    const rawBytes = resources.get(raw.path)!, sourceOffset = requireIntegerInRange(source.sourceOffset, 0, Number.MAX_SAFE_INTEGER, "source offset");
    for (const value of tags) {
      const tag = requireRecord(value, "property tag"), field = requireNonEmptyString(tag.name, "property name"), arrayIndex = tag.arrayIndex === null ? 0 : requireIntegerInRange(tag.arrayIndex, 0, 127, "array index");
      const key = `${field}:${arrayIndex}`; if (seen.has(key)) failFlameGraphIntegrity(`duplicate property tag: ${name}.${key}.`); seen.add(key);
      const hex = tag.payloadHex; if (typeof hex !== "string" || !/^(?:[a-f0-9]{2})*$/.test(hex)) failFlameGraphIntegrity("invalid property payload.");
      const offset = requireIntegerInRange(tag.payloadOffset, sourceOffset, sourceOffset + rawBytes.length, "property offset") - sourceOffset;
      let header = requireIntegerInRange(tag.offset, sourceOffset, sourceOffset + rawBytes.length - 1, "property header") - sourceOffset;
      let more = (rawBytes[header++]! & 64) !== 0;
      while (more && header < offset) more = (rawBytes[header++]! & 128) !== 0;
      const info = rawBytes[header];
      if (more || header >= offset || info === undefined || (info & 15) !== tag.type) failFlameGraphIntegrity(`property header differs: ${name}.${field}.`);
      if (bytesToHex(rawBytes.subarray(offset, offset + hex.length / 2)) !== hex) failFlameGraphIntegrity(`property bytes differ: ${name}.${field}.`);
      const payload = rawBytes.subarray(offset, offset + hex.length / 2), view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
      const property = Array.isArray(properties[field]) ? properties[field][arrayIndex] : properties[field];
      if (tag.type === 5) {
        const target = requireRecord(tag.value, "reference tag");
        if (decodeCompactIndex(payload) !== target.index || readQualifiedReference(property, field) !== (target.object ?? null)) failFlameGraphIntegrity(`property reference differs: ${name}.${field}.`);
      } else if (tag.type === 10 && tag.structName === "Color") {
        if (!deepEqual(property, { struct: "Color", type: 10, unparsedHex: hex })) failFlameGraphIntegrity(`property color differs: ${name}.${field}.`);
      } else {
        const decoded = tag.type === 1 && payload.length === 1 ? payload[0]
          : tag.type === 2 && payload.length === 4 ? view.getInt32(0, true)
          : tag.type === 4 && payload.length === 4 ? view.getFloat32(0, true)
          : tag.type === 3 && payload.length === 0 ? (info & 128) !== 0 : failFlameGraph(`unsupported property encoding: ${name}.${field}.`);
        if (!deepEqual(property, tag.value) || !deepEqual(decoded, tag.value)) failFlameGraphIntegrity(`property value differs: ${name}.${field}.`);
      }
    }
    if (Object.keys(properties).some(field => !seen.has(`${field}:0`))) failFlameGraphIntegrity(`property lacks source tag: ${name}.`);
    nodes.set(name, node);
  }
  for (const [name, current] of nodes) for (const value of current.propertyTags as unknown[]) {
    const tag = requireRecord(value, "property tag"); if (tag.type !== 5) continue;
    const target = requireRecord(tag.value, "reference tag");
    if (target.object === null && target.index === 0) continue;
    const dependency = nodes.get(String(target.object));
    if (!dependency) failFlameGraphIntegrity(`missing source dependency: ${String(target.object)}.`);
    const source = requireRecord(dependency.source, "dependency source");
    if (target.index !== source.exportIndex || source.packageSha256 !== requireRecord(current.source, "node source").packageSha256) failFlameGraphIntegrity(`reference export identity differs: ${name}.${String(tag.name)}.`);
  }
  function node(name: string, type: string): RecordValue {
    const result = nodes.get(name); if (!result || result.classDefinition !== type) failFlameGraph(`missing ${type} dependency: ${name}.`); return result;
  }
  function values(name: string, type: string, allowed: readonly string[]): RecordValue {
    const current = node(name, type), own = requireRecord(current.properties, `${name} properties`);
    const result = { ...inherited(type), ...own };
    if (Object.keys(result).some(key => !allowed.includes(key))) failFlameGraph(`unknown active property: ${name}.`);
    return result;
  }
  const baseFields = ["DefaultMaterial", "FallbackMaterial"];
  const scalar = (nodeValues: RecordValue, key: string) => requireFiniteNumber(nodeValues[key] === undefined ? 0 : nodeValues[key], key);
  const flag = (nodeValues: RecordValue, key: string) => nodeValues[key] === undefined ? false : typeof nodeValues[key] === "boolean" ? nodeValues[key] as boolean : failFlameGraph(`${key} must be boolean.`);
  const ref = (nodeValues: RecordValue, key: string) => readQualifiedReference(nodeValues[key], key);
  function decodeSerializedBgraColor(value: unknown): NativeFlameColor {
    const data = requireRecord(value, "Color"), hex = data.unparsedHex;
    if (data.struct !== "Color" || data.type !== 10 || typeof hex !== "string" || !/^[a-f0-9]{8}$/.test(hex)) failFlameGraph("unsupported source Color layout.");
    const bytes = [0, 2, 4, 6].map(index => Number.parseInt(hex.slice(index, index + 2), 16));
    return { bgraHex: hex, rgbaBytes: [bytes[2]!, bytes[1]!, bytes[0]!, bytes[3]!] };
  }
  const reader: NativeFlameNodeReader<PreservedNativeFlameTexture> = {
    readShaderNode(_slot, rootName) {
      const data = values(rootName, "Engine.Shader", [
        ...baseFields, "DetailScale", "Diffuse", "OutputBlending", "TwoSided", "ZWrite", "AlphaTest", "AlphaRef",
        ...nativeFlameInactiveShaderReferences, ...nativeFlameInactiveShaderFlags,
      ]);
      return {
        defaultMaterial: ref(data, "DefaultMaterial"), diffuse: ref(data, "Diffuse"),
        inactiveReferences: Object.fromEntries(nativeFlameInactiveShaderReferences.map(key => [key, ref(data, key)])),
        inactiveFlags: Object.fromEntries(nativeFlameInactiveShaderFlags.map(key => [key, flag(data, key)])),
        outputBlending: scalar(data, "OutputBlending"), twoSided: flag(data, "TwoSided"),
        zWrite: flag(data, "ZWrite"), alphaTest: flag(data, "AlphaTest"), alphaRef: scalar(data, "AlphaRef"),
      };
    },
    readCombinerNode(objectName) {
      const data = values(objectName, "Engine.Combiner", [...baseFields, "CombineOperation", "AlphaOperation", "Material1", "Material2", "Mask", "Modulate2X", "Modulate4X", "InvertMask"]);
      return {
        defaultMaterial: ref(data, "DefaultMaterial"), material1: ref(data, "Material1"), material2: ref(data, "Material2"),
        mask: ref(data, "Mask"), fallbackMaterial: ref(data, "FallbackMaterial"),
        combineOperation: scalar(data, "CombineOperation"), alphaOperation: scalar(data, "AlphaOperation"),
        modulate2X: flag(data, "Modulate2X"), modulate4X: flag(data, "Modulate4X"), invertMask: flag(data, "InvertMask"),
      };
    },
    readFadeNode(objectName) {
      const data = values(objectName, "Engine.FadeColor", [...baseFields, "Color1", "Color2", "ColorFadeType", "FadePeriod", "FadePhase"]);
      return {
        defaultMaterial: ref(data, "DefaultMaterial"), fallbackMaterial: ref(data, "FallbackMaterial"),
        color1: decodeSerializedBgraColor(data.Color1), color2: decodeSerializedBgraColor(data.Color2),
        colorFadeType: scalar(data, "ColorFadeType"), fadePeriod: scalar(data, "FadePeriod"), fadePhase: scalar(data, "FadePhase"),
      };
    },
    readTextureNode(objectName) {
      const current = node(objectName, "Engine.Texture");
      const data = values(objectName, "Engine.Texture", [...baseFields, "DetailScale", "LODSet", "MaxColor", "MipZero", "InternalTime", "Format", "UBits", "VBits", "USize", "VSize", "UClamp", "VClamp", "UClampMode", "VClampMode", "AnimNext", "MinFrameRate", "MaxFrameRate", "TotalFrameNum", "Detail", "bMasked", "bAlphaTexture", "bTwoSided"]);
      const width = scalar(data, "USize"), height = scalar(data, "VSize"), format = scalar(data, "Format");
      const image = descriptor(current.image), rawExport = descriptor(current.rawExport);
      validateNativeFlamePngHeader(resources.get(image.path)!, width, height, failFlameGraphIntegrity);
      const ddsInfo = requireRecord(current.dds, "DDS status"), native = requireRecord(current.nativeTextureSource, "native texture source");
      const dds = ddsInfo.status === "available" ? resource(ddsInfo.file, ddsInfo) : null;
      const mips: (AssetPackageFile & { level: number; width: number; height: number })[] = [];
      if (native.status === "preserved") {
        const nativePath = requireNonEmptyString(native.manifest, "native texture manifest"), metadata = json(nativePath), source = requireRecord(metadata.source, "native texture source identity");
        if (source.packageSha256 !== pinnedTexturesPackageSha256 || source.sourceExportSha256 !== rawExport.sha256) failFlameGraphIntegrity("native texture source differs.");
        if (metadata.kind !== "native-texture-source" || metadata.schemaVersion !== 1 || source.object !== objectName || requireRecord(metadata.format, "native format").id !== format) failFlameGraph("native texture source differs.");
        const directory = nativePath.slice(0, nativePath.lastIndexOf("/") + 1);
        for (const value of requireList(metadata.mips, 16, "native mips")) {
          const mip = requireRecord(value, "native mip"), level = mips.length, file = resource(`${directory}${requireNonEmptyString(mip.file, "mip file")}`, { sha256: mip.sha256, bytes: mip.sourceBytes });
          if (mip.level !== level || mip.width !== Math.max(1, width >> level) || mip.height !== Math.max(1, height >> level)) failFlameGraphIntegrity("native mip dimensions/order differ.");
          const original = resources.get(rawExport.path)!, origin = requireIntegerInRange(source.sourceOffset, 0, Number.MAX_SAFE_INTEGER, "texture source offset");
          const start = requireIntegerInRange(mip.sourceOffset, origin, origin + original.length, "mip source offset") - origin;
          const blockBytes = Math.max(1, Math.ceil((mip.width as number) / 4)) * Math.max(1, Math.ceil((mip.height as number) / 4)) * (format === nativeFlameTextureFormats.glow ? 16 : 8);
          if (file.bytes !== blockBytes || bytesToHex(original.subarray(start, start + file.bytes)) !== bytesToHex(resources.get(file.path)!)) failFlameGraphIntegrity("native mip bytes differ from the original export.");
          mips.push({ ...file, level, width: mip.width as number, height: mip.height as number });
        }
        if (!mips.length || mips.length !== metadata.mipCount || mips.length !== native.mips || mips.reduce((sum, mip) => sum + mip.bytes, 0) !== native.nativeMipBytes) failFlameGraphIntegrity("native mip inventory differs.");
      } else if (objectName !== nativeFlameGlowTextureObject || native.status !== "unsupported-layout" || native.originalExportRetained !== true) failFlameGraph("unsupported native texture preservation state.");
      return {
        defaultMaterial: ref(data, "DefaultMaterial"), fallbackMaterial: ref(data, "FallbackMaterial"), detail: ref(data, "Detail"),
        masked: flag(data, "bMasked"), alphaTexture: flag(data, "bAlphaTexture"), twoSided: flag(data, "bTwoSided"),
        uBits: scalar(data, "UBits"), vBits: scalar(data, "VBits"), uClamp: scalar(data, "UClamp"), vClamp: scalar(data, "VClamp"),
        animNext: ref(data, "AnimNext"), minFrameRate: scalar(data, "MinFrameRate"), maxFrameRate: scalar(data, "MaxFrameRate"), totalFrameNum: scalar(data, "TotalFrameNum"),
        texture: { object: objectName, width, height, format, uClampMode: scalar(data, "UClampMode"), vClampMode: scalar(data, "VClampMode"), image, rawExport, dds, mips },
      };
    },
  };
  const built = buildValidatedNativeFlameGraph(reader, failFlameGraph);
  const edges = requireList(graph.edges, 256, "edges"), actualEdges = new Set<string>(), expectedEdges = new Set<string>();
  for (const [name, current] of nodes) {
    for (const [field, value] of Object.entries(requireRecord(current.properties, "node properties"))) if (isPlainRecord(value) && typeof value.object === "string") expectedEdges.add(`${name}|${field}|${value.object}`);
    if (typeof current.classDefinition === "string") for (const [field, value] of Object.entries(inherited(current.classDefinition))) if (isPlainRecord(value) && typeof value.object === "string") expectedEdges.add(`${name}|inherited.${field}|${value.object}`);
  }
  for (const value of edges) {
    const edge = requireRecord(value, "edge"), from = requireNonEmptyString(edge.from, "edge source"), to = requireNonEmptyString(edge.to, "edge target"), key = `${from}|${requireNonEmptyString(edge.field, "edge field")}|${to}`;
    if (!nodes.has(from) || !nodes.has(to) || actualEdges.has(key)) failFlameGraphIntegrity("edge dependency is missing or duplicated."); actualEdges.add(key);
  }
  if (actualEdges.size !== expectedEdges.size || [...expectedEdges].some(edge => !actualEdges.has(edge))) failFlameGraphIntegrity("graph edges differ from source dependencies.");
  const billboard = readNativeFlameBillboardPropertyTag(requireList(graph.nativeMeshPropertyTags, 16, "mesh tags"), failFlameGraph);
  return assembleValidatedNativeFlamePlan(built, {
    graph: graphFile, slotGraphSha256s: [graphFile.sha256, graphFile.sha256],
    billboard, resources, provenance: { graph, classes, nodes },
  });
}
