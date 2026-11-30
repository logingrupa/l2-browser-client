import { sha256, type AssetPackage, type AssetPackageFile } from "../../assets/package/readAssetPackage";

type RecordValue = Record<string, unknown>;

export interface NativeFlameColor {
  readonly bgraHex: string;
  readonly rgbaBytes: readonly [number, number, number, number];
}

export interface NativeFlameTexture {
  readonly object: string;
  readonly width: number;
  readonly height: number;
  readonly format: number;
  readonly uClampMode: number;
  readonly vClampMode: number;
  readonly image: AssetPackageFile;
}

export interface PreservedNativeFlameTexture extends NativeFlameTexture {
  readonly rawExport: AssetPackageFile;
  readonly dds: AssetPackageFile | null;
  readonly mips: readonly (AssetPackageFile & { level: number; width: number; height: number })[];
}

export interface NativeFlameShader {
  readonly slot: 0 | 1;
  readonly object: string;
  readonly diffuse: string;
  readonly outputBlending: number;
  readonly twoSided: boolean;
  readonly zWrite: boolean;
  readonly alphaTest: boolean;
  readonly alphaRef: number;
}

export interface NativeFlamePlan {
  readonly modelId: string;
  readonly sourceMesh: string;
  readonly graph: AssetPackageFile | null;
  readonly slotGraphSha256s: readonly [string, string];
  readonly billboard: boolean;
  readonly shaders: readonly [NativeFlameShader, NativeFlameShader];
  readonly animation: { readonly frames: readonly NativeFlameTexture[]; readonly minFrameRate: number; readonly maxFrameRate: number; readonly totalFrameNum: number };
  readonly glow: NativeFlameTexture;
  readonly fade: { readonly object: string; readonly color1: NativeFlameColor; readonly color2: NativeFlameColor; readonly colorFadeType: number; readonly fadePeriod: number; readonly fadePhase: number };
  readonly combiner: { readonly object: string; readonly material1: string; readonly material2: string; readonly mask: null; readonly combineOperation: number; readonly alphaOperation: number; readonly modulate2X: boolean; readonly modulate4X: boolean; readonly invertMask: boolean };
  readonly resources: ReadonlyMap<string, Uint8Array>;
  readonly provenance: { readonly graph: RecordValue; readonly classes: ReadonlyMap<string, RecordValue>; readonly nodes: ReadonlyMap<string, RecordValue> };
}

export interface PreservedNativeFlamePlan extends NativeFlamePlan {
  readonly graph: AssetPackageFile;
  readonly animation: { readonly frames: readonly PreservedNativeFlameTexture[]; readonly minFrameRate: number; readonly maxFrameRate: number; readonly totalFrameNum: number };
  readonly glow: PreservedNativeFlameTexture;
}

export const nativeFlameSourceMesh = "FX_E_S.Flameset.Default_Flame01";
export const nativeFlameModelId = `interlude:${nativeFlameSourceMesh}`;
export const nativeFlameTexturePrefix = "FX_E_T.Flameset.";
export const nativeFlameSlotRoots = [`${nativeFlameTexturePrefix}Default_Flame_Final`, `${nativeFlameTexturePrefix}de_fire_glow_shader`] as const;
export const nativeFlameFirstFrameObject = `${nativeFlameTexturePrefix}de_fire_0000`;
export const nativeFlameGlowCombinerObject = `${nativeFlameTexturePrefix}de_fire_glow_s`;
export const nativeFlameGlowTextureObject = `${nativeFlameTexturePrefix}de_fire_glow`;
export const nativeFlameGlowFadeObject = `${nativeFlameTexturePrefix}FadeColor0`;
export const nativeFlameExpectedDefaultMaterial = "Engine.DefaultTexture";
export const nativeFlameExpectedShaderBlending = [5, 3] as const;
export const nativeFlameExpectedTextureFormat = { animation: 3, glow: 8 } as const;
export const nativeFlameMaximumAnimationFrames = 64;
export const nativeFlameMaximumTextureEdge = 1024;
export const nativeFlameInactiveShaderReferences = [
  "FallbackMaterial", "Opacity", "Specular", "SpecularityMask", "SelfIllumination", "SelfIlluminationMask", "Detail", "NormalMap",
] as const;
export const nativeFlameInactiveShaderFlags = [
  "Wireframe", "ModulateStaticLighting2X", "PerformLightingOnSpecularPass", "TreatAsTwoSided", "ZWrite", "AlphaTest",
] as const;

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
const isPlainObject = (value: unknown): value is RecordValue => typeof value === "object" && value !== null && !Array.isArray(value);
function failFlameGraph(message: string): never { throw new Error(`Native flame graph: ${message}`); }
function requireRecord(value: unknown, label: string): RecordValue { return isPlainObject(value) ? value : failFlameGraph(`${label} must be an object.`); }
function requireList(value: unknown, limit: number, label: string): unknown[] { return Array.isArray(value) && value.length <= limit ? value : failFlameGraph(`${label} is missing or oversized.`); }
function requireNonEmptyString(value: unknown, label: string): string { return typeof value === "string" && value.length > 0 && value.length <= 512 ? value : failFlameGraph(`${label} must be a string.`); }
function requireFiniteNumber(value: unknown, label: string): number { return typeof value === "number" && Number.isFinite(value) ? value : failFlameGraph(`${label} must be finite.`); }
function requireIntegerInRange(value: unknown, low: number, high: number, label: string): number {
  const result = requireFiniteNumber(value, label);
  return Number.isSafeInteger(result) && result >= low && result <= high ? result : failFlameGraph(`${label} is out of range.`);
}
function deepEqual(left: unknown, right: unknown): boolean {
  if (Array.isArray(left) && Array.isArray(right)) return left.length === right.length && left.every((value, index) => deepEqual(value, right[index]));
  if (isPlainObject(left) && isPlainObject(right)) return Object.keys(left).length === Object.keys(right).length && Object.keys(left).every(key => Object.hasOwn(right, key) && deepEqual(left[key], right[key]));
  return left === right;
}
function readQualifiedReference(value: unknown, label: string): string | null {
  if (value === null || value === undefined) return null;
  return requireNonEmptyString(requireRecord(value, label).object, `${label}.object`);
}
function bytesToHex(bytes: Uint8Array): string { return Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join(""); }
function decodeCompactIndex(bytes: Uint8Array): number {
  if (!bytes.length || bytes.length > 5) return failFlameGraph("invalid object index payload.");
  let value = bytes[0]! & 63, shift = 6, more = (bytes[0]! & 64) !== 0;
  for (let index = 1; index < bytes.length; index++) {
    if (!more) failFlameGraph("object index has trailing bytes.");
    const byte = bytes[index]!; value += (byte & 127) * 2 ** shift; shift += 7; more = (byte & 128) !== 0;
  }
  if (more) failFlameGraph("object index is truncated.");
  return bytes[0]! & 128 ? -value : value;
}

export function validateNativeFlamePngHeader(
  bytes: Uint8Array, expectedWidth: number, expectedHeight: number, fail: (message: string) => never,
): void {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 33 || bytesToHex(bytes.subarray(0, 8)) !== "89504e470d0a1a0a" || view.getUint32(8) !== 13
    || bytesToHex(bytes.subarray(12, 16)) !== "49484452" || view.getUint32(16) !== expectedWidth || view.getUint32(20) !== expectedHeight) {
    fail("PNG dimensions/header differ.");
  }
}

export function validateNativeFlameFadeContract(fade: NativeFlamePlan["fade"], fail: (message: string) => never): void {
  if (fade.colorFadeType !== 1) fail("unsupported FadeColor operation.");
  if (!Number.isFinite(Math.fround(fade.fadePeriod)) || Math.fround(fade.fadePeriod) <= 0 || !Number.isFinite(Math.fround(fade.fadePhase))) {
    fail("unsupported FadeColor period/phase.");
  }
  for (const color of [fade.color1, fade.color2]) {
    if (color.rgbaBytes.length !== 4 || !color.rgbaBytes.every(value => Number.isInteger(value) && value >= 0 && value <= 255)) {
      fail("invalid source color bytes.");
    }
  }
}

export function validateNativeFlamePlanContract(plan: NativeFlamePlan, fail: (message: string) => never): void {
  if (plan.modelId !== nativeFlameModelId || plan.sourceMesh !== nativeFlameSourceMesh) fail("unsupported source mesh.");
  if (plan.shaders.length !== 2 || !plan.shaders.every((shader, slot) =>
    shader.slot === slot && shader.object === nativeFlameSlotRoots[slot] && shader.outputBlending === nativeFlameExpectedShaderBlending[slot]
    && typeof shader.twoSided === "boolean" && shader.zWrite === false && shader.alphaTest === false && shader.alphaRef === 0)) {
    fail("unsupported shader blend/depth/alpha operation.");
  }
  const combine = plan.combiner;
  if (combine.object !== nativeFlameGlowCombinerObject || combine.combineOperation !== 2 || combine.alphaOperation !== 0
    || combine.modulate2X !== true || combine.modulate4X !== false || combine.mask !== null || combine.invertMask !== false) {
    fail("unsupported combiner operation.");
  }
  if (plan.animation.frames.length !== plan.animation.totalFrameNum
    || !Number.isInteger(plan.animation.totalFrameNum) || plan.animation.totalFrameNum < 1 || plan.animation.totalFrameNum > nativeFlameMaximumAnimationFrames
    || !Number.isFinite(plan.animation.maxFrameRate) || plan.animation.maxFrameRate <= 0) {
    fail("unsupported texture animation parameters.");
  }
  if (plan.shaders[0].diffuse !== plan.animation.frames[0]?.object || plan.shaders[1].diffuse !== combine.object
    || combine.material1 !== plan.glow.object || combine.material2 !== plan.fade.object
    || plan.glow.object !== nativeFlameGlowTextureObject || plan.fade.object !== nativeFlameGlowFadeObject) {
    fail("shader dependency differs from the validated plan.");
  }
  validateNativeFlameFadeContract(plan.fade, fail);
  if (plan.fade.color1.rgbaBytes[3] !== 0 || plan.fade.color2.rgbaBytes[3] !== 0) fail("unsupported nonzero combiner constant alpha.");
  const firstFrame = plan.animation.frames[0]!;
  for (const [index, frame] of plan.animation.frames.entries()) {
    if (frame.object !== `${nativeFlameTexturePrefix}de_fire_${String(index).padStart(4, "0")}`
      || frame.width !== firstFrame.width || frame.height !== firstFrame.height) {
      fail("animation frame sequence or dimensions differ.");
    }
  }
  for (const texture of [...plan.animation.frames, plan.glow]) {
    const expectedFormat = texture === plan.glow ? nativeFlameExpectedTextureFormat.glow : nativeFlameExpectedTextureFormat.animation;
    if (!Number.isInteger(texture.width) || !Number.isInteger(texture.height)
      || texture.width <= 0 || texture.height <= 0 || texture.width > nativeFlameMaximumTextureEdge || texture.height > nativeFlameMaximumTextureEdge
      || (texture.uClampMode !== 0 && texture.uClampMode !== 1) || (texture.vClampMode !== 0 && texture.vClampMode !== 1)
      || texture.format !== expectedFormat) {
      fail("unsupported texture dimensions, format or addressing.");
    }
  }
}

export async function prepareNativeFlameGraph(asset: AssetPackage): Promise<PreservedNativeFlamePlan> {
  if (asset.manifest.id !== nativeFlameModelId || asset.manifest.kind !== "model" || asset.manifest.source.object !== nativeFlameSourceMesh ||
      asset.manifest.source.sha256 !== "259ed78d45a1ac4780cd3f8eb34c2907cac0e702518dc39c78d81825d6e00a98") failFlameGraph("model source identity differs.");
  if (asset.manifest.files.length > 255 || asset.files.size !== asset.manifest.files.length) failFlameGraph("resource inventory differs.");
  const inventory = new Map<string, AssetPackageFile>(), resources = new Map<string, Uint8Array>();
  for (const file of asset.manifest.files) {
    if (inventory.has(file.path) || !/^native-materials\/[A-Za-z0-9._/-]+$|^(?:model\.glb|provenance\.json)$/.test(file.path) || file.path.split("/").some(part => part === "." || part === ".." || !part)) failFlameGraph("resource path is unsupported or duplicated.");
    const bytes = asset.files.get(file.path);
    if (!bytes || bytes.length !== file.bytes || await sha256(bytes) !== file.sha256) failFlameGraph(`resource hash/length differs: ${file.path}.`);
    inventory.set(file.path, { ...file }); resources.set(file.path, bytes);
  }
  function resource(path: unknown, expected?: RecordValue): AssetPackageFile {
    const file = inventory.get(requireNonEmptyString(path, "resource path"));
    if (!file || expected && (expected.sha256 !== file.sha256 || expected.bytes !== undefined && expected.bytes !== file.bytes)) failFlameGraph(`resource dependency differs: ${String(path)}.`);
    return file;
  }
  function descriptor(value: unknown): AssetPackageFile { const data = requireRecord(value, "resource descriptor"); return resource(data.file, data); }
  function json(path: string): RecordValue {
    const file = resource(path); if (file.bytes > 1024 * 1024) failFlameGraph(`JSON is oversized: ${path}.`);
    try { return requireRecord(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(resources.get(path)!)), path); }
    catch (error) { return failFlameGraph(`invalid JSON ${path}: ${error instanceof Error ? error.message : String(error)}`); }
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
    if (declaration.schemaVersion !== 1 || declaration.object !== name || declaration.nativeSuperClass !== evidence[0] || source.object !== name || source.class !== "Class" || source.classObject !== "Core.Class" || source.packageSha256 !== (name === "Core.Object" ? pinnedCorePackageSha256 : pinnedEnginePackageSha256) ||
        declaration.sourceScript !== `native-materials/source/classes/${name}.uc` || declaration.sourceScriptSha256 !== evidence[1]) failFlameGraph(`class source differs: ${name}.`);
    resource(declaration.sourceScript, { sha256: evidence[1] });
    const raw = resource(declaration.rawExport);
    if (raw.path !== `native-materials/source/classes/${name}.bin` || raw.bytes !== source.sourceBytes || requireList(declaration.unparsed, 0, "class unparsed defaults").length) failFlameGraph(`class export/defaults differ: ${name}.`);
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
    if (!deepEqual(result, declaration.effectiveProperties)) failFlameGraph(`class default inheritance differs: ${name}.`);
    defaults.set(name, result); return result;
  }
  for (const name of classes.keys()) inherited(name);
  const nodes = new Map<string, RecordValue>();
  for (const value of requireList(graph.nodes, 64, "nodes")) {
    const node = requireRecord(value, "node"), source = requireRecord(node.source, "node source"), name = requireNonEmptyString(source.object, "node object");
    if (nodes.has(name) || source.reference !== name || source.resolution !== "exact-qualified-object" ||
        source.packageSha256 !== (name.startsWith("Engine.") ? pinnedEnginePackageSha256 : pinnedTexturesPackageSha256)) failFlameGraph(`node source differs: ${name}.`);
    requireIntegerInRange(source.exportIndex, 1, Number.MAX_SAFE_INTEGER, "source export index");
    if (node.classDefinition === undefined ? name !== "Engine.Palette135" || source.classObject !== "Engine.Palette" : !classes.has(String(node.classDefinition)) || node.classDefinition !== source.classObject) failFlameGraph(`node class differs: ${name}.`);
    const raw = descriptor(node.rawExport);
    if (raw.bytes !== source.sourceBytes) failFlameGraph(`node export length differs: ${name}.`);
    const properties = requireRecord(node.properties, `${name} properties`), tags = requireList(node.propertyTags, 128, "property tags"), seen = new Set<string>();
    const rawBytes = resources.get(raw.path)!, sourceOffset = requireIntegerInRange(source.sourceOffset, 0, Number.MAX_SAFE_INTEGER, "source offset");
    for (const value of tags) {
      const tag = requireRecord(value, "property tag"), field = requireNonEmptyString(tag.name, "property name"), arrayIndex = tag.arrayIndex === null ? 0 : requireIntegerInRange(tag.arrayIndex, 0, 127, "array index");
      const key = `${field}:${arrayIndex}`; if (seen.has(key)) failFlameGraph(`duplicate property tag: ${name}.${key}.`); seen.add(key);
      const hex = tag.payloadHex; if (typeof hex !== "string" || !/^(?:[a-f0-9]{2})*$/.test(hex)) failFlameGraph("invalid property payload.");
      const offset = requireIntegerInRange(tag.payloadOffset, sourceOffset, sourceOffset + rawBytes.length, "property offset") - sourceOffset;
      let header = requireIntegerInRange(tag.offset, sourceOffset, sourceOffset + rawBytes.length - 1, "property header") - sourceOffset;
      let more = (rawBytes[header++]! & 64) !== 0;
      while (more && header < offset) more = (rawBytes[header++]! & 128) !== 0;
      const info = rawBytes[header];
      if (more || header >= offset || info === undefined || (info & 15) !== tag.type) failFlameGraph(`property header differs: ${name}.${field}.`);
      if (bytesToHex(rawBytes.subarray(offset, offset + hex.length / 2)) !== hex) failFlameGraph(`property bytes differ: ${name}.${field}.`);
      const payload = rawBytes.subarray(offset, offset + hex.length / 2), view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
      const property = Array.isArray(properties[field]) ? properties[field][arrayIndex] : properties[field];
      if (tag.type === 5) {
        const target = requireRecord(tag.value, "reference tag");
        if (decodeCompactIndex(payload) !== target.index || readQualifiedReference(property, field) !== (target.object ?? null)) failFlameGraph(`property reference differs: ${name}.${field}.`);
      } else if (tag.type === 10 && tag.structName === "Color") {
        if (!deepEqual(property, { struct: "Color", type: 10, unparsedHex: hex })) failFlameGraph(`property color differs: ${name}.${field}.`);
      } else {
        const decoded = tag.type === 1 && payload.length === 1 ? payload[0]
          : tag.type === 2 && payload.length === 4 ? view.getInt32(0, true)
          : tag.type === 4 && payload.length === 4 ? view.getFloat32(0, true)
          : tag.type === 3 && payload.length === 0 ? (info & 128) !== 0 : failFlameGraph(`unsupported property encoding: ${name}.${field}.`);
        if (!deepEqual(property, tag.value) || !deepEqual(decoded, tag.value)) failFlameGraph(`property value differs: ${name}.${field}.`);
      }
    }
    if (Object.keys(properties).some(field => !seen.has(`${field}:0`))) failFlameGraph(`property lacks source tag: ${name}.`);
    nodes.set(name, node);
  }
  for (const [name, current] of nodes) for (const value of current.propertyTags as unknown[]) {
    const tag = requireRecord(value, "property tag"); if (tag.type !== 5) continue;
    const target = requireRecord(tag.value, "reference tag");
    if (target.object === null && target.index === 0) continue;
    const dependency = nodes.get(String(target.object));
    if (!dependency) failFlameGraph(`missing source dependency: ${String(target.object)}.`);
    const source = requireRecord(dependency.source, "dependency source");
    if (target.index !== source.exportIndex || source.packageSha256 !== requireRecord(current.source, "node source").packageSha256) failFlameGraph(`reference export identity differs: ${name}.${String(tag.name)}.`);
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
  function expectedRef(nodeValues: RecordValue, key: string, expected: string | null): void { if (ref(nodeValues, key) !== expected) failFlameGraph(`unsupported ${key} dependency.`); }
  function requireInactiveFields(nodeValues: RecordValue, refs: readonly string[], flags: readonly string[]): void {
    for (const key of refs) expectedRef(nodeValues, key, null);
    for (const key of flags) if (flag(nodeValues, key)) failFlameGraph(`unsupported active ${key}.`);
  }
  const shader = (slot: 0 | 1): NativeFlameShader => {
    const name = nativeFlameSlotRoots[slot];
    const data = values(name, "Engine.Shader", [
      ...baseFields, "DetailScale", "Diffuse", "OutputBlending", "TwoSided", "AlphaRef",
      ...nativeFlameInactiveShaderReferences, ...nativeFlameInactiveShaderFlags,
    ]);
    const diffuse = slot === 0 ? nativeFlameFirstFrameObject : nativeFlameGlowCombinerObject;
    expectedRef(data, "Diffuse", diffuse);
    expectedRef(data, "DefaultMaterial", nativeFlameExpectedDefaultMaterial);
    requireInactiveFields(data, nativeFlameInactiveShaderReferences, nativeFlameInactiveShaderFlags);
    const outputBlending = scalar(data, "OutputBlending");
    if (outputBlending !== nativeFlameExpectedShaderBlending[slot]) failFlameGraph("unsupported shader blending operation.");
    return { slot, object: name, diffuse, outputBlending, twoSided: flag(data, "TwoSided"), zWrite: flag(data, "ZWrite"), alphaTest: flag(data, "AlphaTest"), alphaRef: requireIntegerInRange(data.AlphaRef ?? 0, 0, 255, "AlphaRef") };
  };
  const shaders = [shader(0), shader(1)] as const;
  const combine = values(nativeFlameGlowCombinerObject, "Engine.Combiner", [...baseFields, "CombineOperation", "AlphaOperation", "Material1", "Material2", "Mask", "Modulate2X", "Modulate4X", "InvertMask"]);
  expectedRef(combine, "Material1", nativeFlameGlowTextureObject); expectedRef(combine, "Material2", nativeFlameGlowFadeObject); expectedRef(combine, "DefaultMaterial", nativeFlameExpectedDefaultMaterial);
  requireInactiveFields(combine, ["Mask", "FallbackMaterial"], ["Modulate4X", "InvertMask"]);
  if (scalar(combine, "CombineOperation") !== 2 || scalar(combine, "AlphaOperation") !== 0) failFlameGraph("unsupported combiner operation.");
  const combiner = { object: nativeFlameGlowCombinerObject, material1: nativeFlameGlowTextureObject, material2: nativeFlameGlowFadeObject, mask: null, combineOperation: scalar(combine, "CombineOperation"), alphaOperation: scalar(combine, "AlphaOperation"), modulate2X: flag(combine, "Modulate2X"), modulate4X: flag(combine, "Modulate4X"), invertMask: flag(combine, "InvertMask") };
  const fadeData = values(nativeFlameGlowFadeObject, "Engine.FadeColor", [...baseFields, "Color1", "Color2", "ColorFadeType", "FadePeriod", "FadePhase"]);
  expectedRef(fadeData, "DefaultMaterial", nativeFlameExpectedDefaultMaterial); expectedRef(fadeData, "FallbackMaterial", nativeFlameGlowTextureObject);
  function decodeSerializedBgraColor(value: unknown): NativeFlameColor {
    const data = requireRecord(value, "Color"), hex = data.unparsedHex;
    if (data.struct !== "Color" || data.type !== 10 || typeof hex !== "string" || !/^[a-f0-9]{8}$/.test(hex)) failFlameGraph("unsupported source Color layout.");
    const bytes = [0, 2, 4, 6].map(index => Number.parseInt(hex.slice(index, index + 2), 16));
    return { bgraHex: hex, rgbaBytes: [bytes[2]!, bytes[1]!, bytes[0]!, bytes[3]!] };
  }
  const fade = { object: nativeFlameGlowFadeObject, color1: decodeSerializedBgraColor(fadeData.Color1), color2: decodeSerializedBgraColor(fadeData.Color2), colorFadeType: scalar(fadeData, "ColorFadeType"), fadePeriod: scalar(fadeData, "FadePeriod"), fadePhase: scalar(fadeData, "FadePhase") };
  if (fade.colorFadeType !== 1 || fade.fadePeriod <= 0) failFlameGraph("unsupported fade operation/period.");
  function texture(name: string): { texture: PreservedNativeFlameTexture; data: RecordValue } {
    const current = node(name, "Engine.Texture"), data = values(name, "Engine.Texture", [...baseFields, "DetailScale", "LODSet", "MaxColor", "MipZero", "InternalTime", "Format", "UBits", "VBits", "USize", "VSize", "UClamp", "VClamp", "UClampMode", "VClampMode", "AnimNext", "MinFrameRate", "MaxFrameRate", "TotalFrameNum", "Detail", "bMasked", "bAlphaTexture", "bTwoSided"]);
    expectedRef(data, "DefaultMaterial", nativeFlameExpectedDefaultMaterial); requireInactiveFields(data, ["FallbackMaterial", "Detail"], ["bMasked", "bAlphaTexture", "bTwoSided"]);
    const width = requireIntegerInRange(data.USize, 1, 8192, "USize"), height = requireIntegerInRange(data.VSize, 1, 8192, "VSize"), format = requireIntegerInRange(data.Format, 0, 11, "Format");
    const expectedFormat = name === nativeFlameGlowTextureObject ? nativeFlameExpectedTextureFormat.glow : nativeFlameExpectedTextureFormat.animation;
    if (2 ** requireIntegerInRange(data.UBits, 0, 13, "UBits") !== width || 2 ** requireIntegerInRange(data.VBits, 0, 13, "VBits") !== height || data.UClamp !== width || data.VClamp !== height || format !== expectedFormat) failFlameGraph("texture dimensions/format differ.");
    const image = descriptor(current.image), rawExport = descriptor(current.rawExport), bytes = resources.get(image.path)!;
    validateNativeFlamePngHeader(bytes, width, height, failFlameGraph);
    const ddsInfo = requireRecord(current.dds, "DDS status"), native = requireRecord(current.nativeTextureSource, "native texture source");
    const dds = ddsInfo.status === "available" ? resource(ddsInfo.file, ddsInfo) : null;
    const mips: (AssetPackageFile & { level: number; width: number; height: number })[] = [];
    if (native.status === "preserved") {
      const nativePath = requireNonEmptyString(native.manifest, "native texture manifest"), metadata = json(nativePath), source = requireRecord(metadata.source, "native texture source identity");
      if (metadata.kind !== "native-texture-source" || metadata.schemaVersion !== 1 || source.object !== name || source.packageSha256 !== pinnedTexturesPackageSha256 || source.sourceExportSha256 !== rawExport.sha256 || requireRecord(metadata.format, "native format").id !== format) failFlameGraph("native texture source differs.");
      const directory = nativePath.slice(0, nativePath.lastIndexOf("/") + 1);
      for (const value of requireList(metadata.mips, 16, "native mips")) {
        const mip = requireRecord(value, "native mip"), level = mips.length, file = resource(`${directory}${requireNonEmptyString(mip.file, "mip file")}`, { sha256: mip.sha256, bytes: mip.sourceBytes });
        if (mip.level !== level || mip.width !== Math.max(1, width >> level) || mip.height !== Math.max(1, height >> level)) failFlameGraph("native mip dimensions/order differ.");
        const original = resources.get(rawExport.path)!, origin = requireIntegerInRange(source.sourceOffset, 0, Number.MAX_SAFE_INTEGER, "texture source offset");
        const start = requireIntegerInRange(mip.sourceOffset, origin, origin + original.length, "mip source offset") - origin;
        const blockBytes = Math.max(1, Math.ceil((mip.width as number) / 4)) * Math.max(1, Math.ceil((mip.height as number) / 4)) * (format === 8 ? 16 : 8);
        if (file.bytes !== blockBytes || bytesToHex(original.subarray(start, start + file.bytes)) !== bytesToHex(resources.get(file.path)!)) failFlameGraph("native mip bytes differ from the original export.");
        mips.push({ ...file, level, width: mip.width as number, height: mip.height as number });
      }
      if (!mips.length || mips.length !== metadata.mipCount || mips.length !== native.mips || mips.reduce((sum, mip) => sum + mip.bytes, 0) !== native.nativeMipBytes) failFlameGraph("native mip inventory differs.");
    } else if (name !== nativeFlameGlowTextureObject || native.status !== "unsupported-layout" || native.originalExportRetained !== true) failFlameGraph("unsupported native texture preservation state.");
    return { texture: { object: name, width, height, format, uClampMode: requireIntegerInRange(data.UClampMode ?? 0, 0, 1, "UClampMode"), vClampMode: requireIntegerInRange(data.VClampMode ?? 0, 0, 1, "VClampMode"), image, rawExport, dds, mips }, data };
  }
  const frames: PreservedNativeFlameTexture[] = [], visited = new Set<string>();
  let next: string | null = nativeFlameFirstFrameObject, first: RecordValue | undefined;
  while (next !== null) {
    if (frames.length >= nativeFlameMaximumAnimationFrames || visited.has(next) || next !== `${nativeFlameTexturePrefix}de_fire_${String(frames.length).padStart(4, "0")}`) failFlameGraph("AnimNext chain is cyclic or differs.");
    visited.add(next); const result = texture(next); first ??= result.data;
    if (frames.length && (result.texture.width !== frames[0]!.width || result.texture.height !== frames[0]!.height)) failFlameGraph("animation frame dimensions differ.");
    frames.push(result.texture); next = ref(result.data, "AnimNext");
  }
  const totalFrameNum = requireIntegerInRange(first!.TotalFrameNum ?? 0, 1, nativeFlameMaximumAnimationFrames, "TotalFrameNum");
  if (frames.length !== totalFrameNum) failFlameGraph("AnimNext count differs from TotalFrameNum.");
  const animation = { frames, minFrameRate: scalar(first!, "MinFrameRate"), maxFrameRate: scalar(first!, "MaxFrameRate"), totalFrameNum };
  const glowResult = texture(nativeFlameGlowTextureObject); if (ref(glowResult.data, "AnimNext") !== null) failFlameGraph("unsupported animated glow dependency.");
  const edges = requireList(graph.edges, 256, "edges"), actualEdges = new Set<string>(), expectedEdges = new Set<string>();
  for (const [name, current] of nodes) {
    for (const [field, value] of Object.entries(requireRecord(current.properties, "node properties"))) if (isPlainObject(value) && typeof value.object === "string") expectedEdges.add(`${name}|${field}|${value.object}`);
    if (typeof current.classDefinition === "string") for (const [field, value] of Object.entries(inherited(current.classDefinition))) if (isPlainObject(value) && typeof value.object === "string") expectedEdges.add(`${name}|inherited.${field}|${value.object}`);
  }
  for (const value of edges) {
    const edge = requireRecord(value, "edge"), from = requireNonEmptyString(edge.from, "edge source"), to = requireNonEmptyString(edge.to, "edge target"), key = `${from}|${requireNonEmptyString(edge.field, "edge field")}|${to}`;
    if (!nodes.has(from) || !nodes.has(to) || actualEdges.has(key)) failFlameGraph("edge dependency is missing or duplicated."); actualEdges.add(key);
  }
  if (actualEdges.size !== expectedEdges.size || [...expectedEdges].some(edge => !actualEdges.has(edge))) failFlameGraph("graph edges differ from source dependencies.");
  const billboardTags = requireList(graph.nativeMeshPropertyTags, 16, "mesh tags").map(value => requireRecord(value, "mesh tag")).filter(tag => tag.name === "bUseBillBoard");
  if (billboardTags.length !== 1 || billboardTags[0]!.type !== 3 || billboardTags[0]!.status !== "decoded" || typeof billboardTags[0]!.value !== "boolean") failFlameGraph("mesh billboard source tag is missing or ambiguous.");
  const plan: PreservedNativeFlamePlan = {
    modelId: asset.manifest.id, sourceMesh: nativeFlameSourceMesh, graph: graphFile, slotGraphSha256s: [graphFile.sha256, graphFile.sha256],
    billboard: billboardTags[0]!.value as boolean, shaders, animation, glow: glowResult.texture, fade, combiner, resources, provenance: { graph, classes, nodes },
  };
  validateNativeFlamePlanContract(plan, failFlameGraph);
  return plan;
}
