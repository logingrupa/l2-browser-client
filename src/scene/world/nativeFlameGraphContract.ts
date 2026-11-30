import type { AssetPackageFile } from "../../assets/package/readAssetPackage";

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
  readonly animation: {
    readonly frames: readonly NativeFlameTexture[];
    readonly minFrameRate: number;
    readonly maxFrameRate: number;
    readonly totalFrameNum: number;
  };
  readonly glow: NativeFlameTexture;
  readonly fade: {
    readonly object: string;
    readonly color1: NativeFlameColor;
    readonly color2: NativeFlameColor;
    readonly colorFadeType: number;
    readonly fadePeriod: number;
    readonly fadePhase: number;
  };
  readonly combiner: {
    readonly object: string;
    readonly material1: string;
    readonly material2: string;
    readonly mask: null;
    readonly combineOperation: number;
    readonly alphaOperation: number;
    readonly modulate2X: boolean;
    readonly modulate4X: boolean;
    readonly invertMask: boolean;
  };
  readonly resources: ReadonlyMap<string, Uint8Array>;
  readonly provenance: {
    readonly graph: Record<string, unknown>;
    readonly classes: ReadonlyMap<string, Record<string, unknown>>;
    readonly nodes: ReadonlyMap<string, Record<string, unknown>>;
  };
}

export interface NativeFlameNodeReader<TTexture extends NativeFlameTexture> {
  readShaderNode(slot: 0 | 1, rootName: string): {
    readonly defaultMaterial: string | null;
    readonly diffuse: string | null;
    readonly inactiveReferences: Readonly<Record<string, string | null>>;
    readonly inactiveFlags: Readonly<Record<string, boolean>>;
    readonly outputBlending: number;
    readonly twoSided: boolean;
    readonly zWrite: boolean;
    readonly alphaTest: boolean;
    readonly alphaRef: number;
  };
  readTextureNode(objectName: string): {
    readonly defaultMaterial: string | null;
    readonly fallbackMaterial: string | null;
    readonly detail: string | null;
    readonly masked: boolean;
    readonly alphaTexture: boolean;
    readonly twoSided: boolean;
    readonly uBits: number;
    readonly vBits: number;
    readonly uClamp: number;
    readonly vClamp: number;
    readonly animNext: string | null;
    readonly minFrameRate: number;
    readonly maxFrameRate: number;
    readonly totalFrameNum: number;
    readonly texture: TTexture;
  };
  readCombinerNode(objectName: string): {
    readonly defaultMaterial: string | null;
    readonly material1: string | null;
    readonly material2: string | null;
    readonly mask: string | null;
    readonly fallbackMaterial: string | null;
    readonly combineOperation: number;
    readonly alphaOperation: number;
    readonly modulate2X: boolean;
    readonly modulate4X: boolean;
    readonly invertMask: boolean;
  };
  readFadeNode(objectName: string): {
    readonly defaultMaterial: string | null;
    readonly fallbackMaterial: string | null;
    readonly color1: NativeFlameColor;
    readonly color2: NativeFlameColor;
    readonly colorFadeType: number;
    readonly fadePeriod: number;
    readonly fadePhase: number;
  };
}

export const nativeFlameSourceMesh = "FX_E_S.Flameset.Default_Flame01";
export const nativeFlameModelId = `interlude:${nativeFlameSourceMesh}`;
export const nativeFlameTexturePrefix = "FX_E_T.Flameset.";
export const nativeFlameSlotRoots = [`${nativeFlameTexturePrefix}Default_Flame_Final`, `${nativeFlameTexturePrefix}de_fire_glow_shader`] as const;
const nativeFlameFirstFrameObject = `${nativeFlameTexturePrefix}de_fire_0000`;
const nativeFlameGlowCombinerObject = `${nativeFlameTexturePrefix}de_fire_glow_s`;
export const nativeFlameGlowTextureObject = `${nativeFlameTexturePrefix}de_fire_glow`;
const nativeFlameGlowFadeObject = `${nativeFlameTexturePrefix}FadeColor0`;
export const nativeFlameExpectedDefaultMaterial = "Engine.DefaultTexture";
export const nativeFlameInactiveShaderReferences = [
  "FallbackMaterial", "Opacity", "Specular", "SpecularityMask", "SelfIllumination", "SelfIlluminationMask", "Detail", "NormalMap",
] as const;
export const nativeFlameInactiveShaderFlags = [
  "Wireframe", "ModulateStaticLighting2X", "PerformLightingOnSpecularPass", "TreatAsTwoSided", "ZWrite", "AlphaTest",
] as const;

const expectedShaderBlending = [5, 3] as const;
const expectedTextureFormat = { animation: 3, glow: 8 } as const;
const maximumAnimationFrames = 64;
const maximumTextureEdge = 1024;
const booleanPropertyTagType = 3;

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
}

function expectedFrameObjectAt(index: number): string {
  return `${nativeFlameTexturePrefix}de_fire_${String(index).padStart(4, "0")}`;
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

export function validateNativeFlameAnimationTiming(
  animation: Pick<NativeFlamePlan["animation"], "maxFrameRate" | "totalFrameNum">,
  fail: (message: string) => never,
): void {
  if (!Number.isFinite(animation.maxFrameRate) || animation.maxFrameRate <= 0
    || !Number.isInteger(animation.totalFrameNum) || animation.totalFrameNum < 1 || animation.totalFrameNum > maximumAnimationFrames) {
    fail("unsupported texture animation parameters.");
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

export function readNativeFlameBillboardPropertyTag(
  tags: readonly unknown[], fail: (message: string) => never, reasonPrefix = "",
): boolean {
  const billboardTags = tags.filter(tag => typeof tag === "object" && tag !== null && !Array.isArray(tag) && (tag as Record<string, unknown>).name === "bUseBillBoard");
  const singleTag = billboardTags.length === 1 ? billboardTags[0] as Record<string, unknown> : null;
  if (singleTag === null || singleTag.type !== booleanPropertyTagType || singleTag.status !== "decoded" || typeof singleTag.value !== "boolean") {
    fail(`${reasonPrefix}mesh billboard source tag is missing or ambiguous.`);
  }
  return singleTag.value;
}

export function validateNativeFlamePlanContract(plan: NativeFlamePlan, fail: (message: string) => never): void {
  if (plan.modelId !== nativeFlameModelId || plan.sourceMesh !== nativeFlameSourceMesh) fail("unsupported source mesh.");
  if (plan.shaders.length !== 2 || !plan.shaders.every((shader, slot) =>
    shader.slot === slot && shader.object === nativeFlameSlotRoots[slot] && shader.outputBlending === expectedShaderBlending[slot]
    && typeof shader.twoSided === "boolean" && shader.zWrite === false && shader.alphaTest === false && shader.alphaRef === 0)) {
    fail("unsupported shader blend/depth/alpha operation.");
  }
  const combine = plan.combiner;
  if (combine.object !== nativeFlameGlowCombinerObject || combine.combineOperation !== 2 || combine.alphaOperation !== 0
    || combine.modulate2X !== true || combine.modulate4X !== false || combine.mask !== null || combine.invertMask !== false) {
    fail("unsupported combiner operation.");
  }
  validateNativeFlameAnimationTiming(plan.animation, fail);
  if (plan.animation.frames.length !== plan.animation.totalFrameNum) fail("AnimNext count differs from TotalFrameNum.");
  if (plan.shaders[0].diffuse !== plan.animation.frames[0]?.object || plan.shaders[1].diffuse !== combine.object
    || combine.material1 !== plan.glow.object || combine.material2 !== plan.fade.object
    || plan.glow.object !== nativeFlameGlowTextureObject || plan.fade.object !== nativeFlameGlowFadeObject) {
    fail("shader dependency differs from the validated plan.");
  }
  validateNativeFlameFadeContract(plan.fade, fail);
  if (plan.fade.color1.rgbaBytes[3] !== 0 || plan.fade.color2.rgbaBytes[3] !== 0) fail("unsupported nonzero combiner constant alpha.");
  const firstFrame = plan.animation.frames[0]!;
  for (const [index, frame] of plan.animation.frames.entries()) {
    if (frame.object !== expectedFrameObjectAt(index) || frame.width !== firstFrame.width || frame.height !== firstFrame.height) {
      fail("animation frame sequence or dimensions differ.");
    }
  }
  for (const texture of [...plan.animation.frames, plan.glow]) {
    const formatExpected = texture === plan.glow ? expectedTextureFormat.glow : expectedTextureFormat.animation;
    if (!Number.isInteger(texture.width) || !Number.isInteger(texture.height)
      || texture.width <= 0 || texture.height <= 0 || texture.width > maximumTextureEdge || texture.height > maximumTextureEdge
      || (texture.uClampMode !== 0 && texture.uClampMode !== 1) || (texture.vClampMode !== 0 && texture.vClampMode !== 1)
      || texture.format !== formatExpected) {
      fail("unsupported texture dimensions, format or addressing.");
    }
  }
}

export function buildValidatedNativeFlameGraph<TTexture extends NativeFlameTexture>(
  reader: NativeFlameNodeReader<TTexture>,
  fail: (message: string) => never,
): {
  readonly shaders: readonly [NativeFlameShader, NativeFlameShader];
  readonly animation: { readonly frames: readonly TTexture[]; readonly minFrameRate: number; readonly maxFrameRate: number; readonly totalFrameNum: number };
  readonly glow: TTexture;
  readonly fade: NativeFlamePlan["fade"];
  readonly combiner: NativeFlamePlan["combiner"];
} {
  const buildShader = (slot: 0 | 1): NativeFlameShader => {
    const rootName = nativeFlameSlotRoots[slot];
    const data = reader.readShaderNode(slot, rootName);
    const expectedDiffuse = slot === 0 ? nativeFlameFirstFrameObject : nativeFlameGlowCombinerObject;
    if (data.diffuse !== expectedDiffuse) fail(`unsupported Diffuse dependency on ${rootName}.`);
    if (data.defaultMaterial !== nativeFlameExpectedDefaultMaterial) fail(`unsupported DefaultMaterial dependency on ${rootName}.`);
    for (const fieldName of nativeFlameInactiveShaderReferences) {
      if (data.inactiveReferences[fieldName] !== null) fail(`unsupported ${fieldName} dependency.`);
    }
    for (const fieldName of nativeFlameInactiveShaderFlags) {
      if (data.inactiveFlags[fieldName]) fail(`unsupported active ${fieldName}.`);
    }
    if (data.outputBlending !== expectedShaderBlending[slot]) fail("unsupported shader blending operation.");
    if (!Number.isSafeInteger(data.alphaRef) || data.alphaRef < 0 || data.alphaRef > 255) fail("AlphaRef is out of range.");
    return {
      slot, object: rootName, diffuse: expectedDiffuse, outputBlending: data.outputBlending,
      twoSided: data.twoSided, zWrite: data.zWrite, alphaTest: data.alphaTest, alphaRef: data.alphaRef,
    };
  };
  const shaders: readonly [NativeFlameShader, NativeFlameShader] = [buildShader(0), buildShader(1)];

  const combinerData = reader.readCombinerNode(nativeFlameGlowCombinerObject);
  if (combinerData.material1 !== nativeFlameGlowTextureObject || combinerData.material2 !== nativeFlameGlowFadeObject
    || combinerData.defaultMaterial !== nativeFlameExpectedDefaultMaterial || combinerData.mask !== null || combinerData.fallbackMaterial !== null) {
    fail("unsupported combiner dependencies.");
  }
  if (combinerData.combineOperation !== 2 || combinerData.alphaOperation !== 0 || !combinerData.modulate2X || combinerData.modulate4X || combinerData.invertMask) {
    fail("unsupported combiner operation.");
  }
  const combiner: NativeFlamePlan["combiner"] = {
    object: nativeFlameGlowCombinerObject, material1: nativeFlameGlowTextureObject, material2: nativeFlameGlowFadeObject,
    mask: null, combineOperation: combinerData.combineOperation, alphaOperation: combinerData.alphaOperation,
    modulate2X: combinerData.modulate2X, modulate4X: combinerData.modulate4X, invertMask: combinerData.invertMask,
  };

  const fadeData = reader.readFadeNode(nativeFlameGlowFadeObject);
  if (fadeData.defaultMaterial !== nativeFlameExpectedDefaultMaterial || fadeData.fallbackMaterial !== nativeFlameGlowTextureObject) {
    fail("unsupported FadeColor dependencies.");
  }
  const fade: NativeFlamePlan["fade"] = {
    object: nativeFlameGlowFadeObject, color1: fadeData.color1, color2: fadeData.color2,
    colorFadeType: fadeData.colorFadeType, fadePeriod: fadeData.fadePeriod, fadePhase: fadeData.fadePhase,
  };
  validateNativeFlameFadeContract(fade, fail);
  if (fade.color1.rgbaBytes[3] !== 0 || fade.color2.rgbaBytes[3] !== 0) fail("unsupported nonzero combiner constant alpha.");

  const validateTextureNode = (objectName: string, formatExpected: number) => {
    const data = reader.readTextureNode(objectName);
    if (data.defaultMaterial !== nativeFlameExpectedDefaultMaterial || data.fallbackMaterial !== null || data.detail !== null) {
      fail(`unsupported texture dependency on ${objectName}.`);
    }
    if (data.masked || data.alphaTexture || data.twoSided) fail(`unsupported active texture flag on ${objectName}.`);
    const { width, height, format, uClampMode, vClampMode } = data.texture;
    if (!Number.isSafeInteger(width) || width < 1 || width > maximumTextureEdge
      || !Number.isSafeInteger(height) || height < 1 || height > maximumTextureEdge
      || !Number.isSafeInteger(data.uBits) || data.uBits < 0 || data.uBits > 13 || 2 ** data.uBits !== width
      || !Number.isSafeInteger(data.vBits) || data.vBits < 0 || data.vBits > 13 || 2 ** data.vBits !== height
      || data.uClamp !== width || data.vClamp !== height || format !== formatExpected
      || (uClampMode !== 0 && uClampMode !== 1) || (vClampMode !== 0 && vClampMode !== 1)) {
      fail("texture dimensions/format differ.");
    }
    return data;
  };

  const frames: TTexture[] = [];
  const visited = new Set<string>();
  let nextObject: string | null = nativeFlameFirstFrameObject;
  let firstFrameData: ReturnType<typeof validateTextureNode> | null = null;
  while (nextObject !== null) {
    if (frames.length >= maximumAnimationFrames || visited.has(nextObject) || nextObject !== expectedFrameObjectAt(frames.length)) {
      fail("AnimNext chain is cyclic or differs.");
    }
    visited.add(nextObject);
    const current = validateTextureNode(nextObject, expectedTextureFormat.animation);
    firstFrameData ??= current;
    if (frames.length > 0 && (current.texture.width !== frames[0]!.width || current.texture.height !== frames[0]!.height)) {
      fail("animation frame dimensions differ.");
    }
    frames.push(current.texture);
    nextObject = current.animNext;
  }
  if (firstFrameData === null) fail("AnimNext chain is empty.");
  const animation = {
    frames, minFrameRate: firstFrameData.minFrameRate, maxFrameRate: firstFrameData.maxFrameRate,
    totalFrameNum: firstFrameData.totalFrameNum,
  };
  validateNativeFlameAnimationTiming(animation, fail);
  if (frames.length !== animation.totalFrameNum) fail("AnimNext count differs from TotalFrameNum.");

  const glowData = validateTextureNode(nativeFlameGlowTextureObject, expectedTextureFormat.glow);
  if (glowData.animNext !== null) fail("unsupported animated glow dependency.");
  return { shaders, animation, glow: glowData.texture, fade, combiner };
}
