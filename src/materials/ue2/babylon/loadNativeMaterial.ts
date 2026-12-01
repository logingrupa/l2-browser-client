import { decodeUtf8Json } from "../../../assets/native/decodeUtf8Json";
import { nativeResourceUrl } from "../../../assets/native/nativeResourceUrl";
import { sha256 } from "../../../assets/package/readAssetPackage";
import { decodeNativeStorePng, type NativeStorePngPixels } from "../../../assets/native/decodeNativeStorePng";
import { settleAllInOrder, settlePairInOrder } from "../../../shared/settleInOrder";
import { MaterialProgramError, parseMaterialProgram, type MaterialProgram, type MaterialTextureImage } from "../model/materialProgram";
import { compileMaterialStagePlan, type MaterialStagePlan, type MaterialTextureSize } from "../model/stagePlan";
import type { TextureMipChainFormat, TextureMipChainPin, TextureMipLevelPin } from "../model/textureMipChain";

export interface LoadedTextureMipLevel {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

export interface LoadedTextureMipChain {
  readonly format: TextureMipChainFormat;
  readonly levels: readonly LoadedTextureMipLevel[];
}

export interface LoadedNativeMaterial {
  readonly materialId: string;
  readonly program: MaterialProgram;
  readonly plan: MaterialStagePlan;
  readonly texturePixels: ReadonlyMap<string, NativeStorePngPixels>;
  readonly textureMipChains: ReadonlyMap<string, LoadedTextureMipChain>;
}

export interface NativeMaterialLoader {
  load(materialId: string, signal: AbortSignal): Promise<LoadedNativeMaterial>;
  dispose(): void;
}

export class NativeMaterialLoadError extends Error {
  override readonly name = "NativeMaterialLoadError";
}

type CachedResourceMap<T> = Map<string, Promise<T>>;

interface MaterialResourceCaches {
  readonly textures: CachedResourceMap<NativeStorePngPixels>;
  readonly mipLevels: CachedResourceMap<Uint8Array<ArrayBuffer>>;
}

const materialIdPattern = /^[a-f0-9]{64}$/;
const maximumProgramBytes = 4 * 1024 * 1024;

function pinnedResourceKey(path: string, expectedSha256: string, bytes: number): string {
  return `${path}\0${expectedSha256}\0${bytes}`;
}

function cachedPromise<T>(cache: CachedResourceMap<T>, key: string, start: () => Promise<T>): Promise<T> {
  let pending = cache.get(key);
  if (!pending) {
    pending = start();
    pending.catch(() => {});
    cache.set(key, pending);
  }
  return pending;
}

function awaitWithSignal<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      value => { signal.removeEventListener("abort", onAbort); resolve(value); },
      error => { signal.removeEventListener("abort", onAbort); reject(error); },
    );
  });
}

export function nativeMaterialProgramPath(materialId: string): string {
  if (!materialIdPattern.test(materialId)) throw new NativeMaterialLoadError(`Native material id ${JSON.stringify(materialId)} is not a program SHA-256.`);
  return `/l2/native-materials/${materialId}/program.json`;
}

async function fetchPinnedBytes(path: string, expectedSha256: string, maximumBytes: number, signal: AbortSignal): Promise<Uint8Array<ArrayBuffer>> {
  const answer = await fetch(nativeResourceUrl(path), { signal });
  if (!answer.ok) throw new NativeMaterialLoadError(`Native material resource ${path} answered ${answer.status}.`);
  const bytes = new Uint8Array(await answer.arrayBuffer());
  if (bytes.length === 0 || bytes.length > maximumBytes) throw new NativeMaterialLoadError(`Native material resource ${path} holds ${bytes.length} bytes, outside 1 to ${maximumBytes}.`);
  if (await sha256(bytes) !== expectedSha256) throw new NativeMaterialLoadError(`Native material resource ${path} differs from its SHA-256 ${expectedSha256}.`);
  return bytes;
}

async function loadTextureImage(image: MaterialTextureImage, signal: AbortSignal): Promise<NativeStorePngPixels> {
  const bytes = await fetchPinnedBytes(image.path, image.sha256, image.bytes, signal);
  if (bytes.length !== image.bytes) throw new NativeMaterialLoadError(`Native texture ${image.path} holds ${bytes.length} bytes, not ${image.bytes}.`);
  return decodeNativeStorePng(bytes, signal);
}

async function loadMipLevelBytes(level: TextureMipLevelPin, signal: AbortSignal): Promise<Uint8Array<ArrayBuffer>> {
  const data = await fetchPinnedBytes(level.path, level.sha256, level.bytes, signal);
  if (data.length !== level.bytes) throw new NativeMaterialLoadError(`Native texture mip level ${level.path} holds ${data.length} bytes, not ${level.bytes}.`);
  return data;
}

async function loadTextureMipChain(
  chain: TextureMipChainPin, frameNode: string, size: MaterialTextureSize, signal: AbortSignal,
  mipLevels: CachedResourceMap<Uint8Array<ArrayBuffer>>,
): Promise<LoadedTextureMipChain> {
  const [firstLevel] = chain.levels;
  const firstWidth = size.width >> chain.firstMip, firstHeight = size.height >> chain.firstMip;
  if (firstLevel?.width !== firstWidth || firstLevel.height !== firstHeight) {
    throw new NativeMaterialLoadError(`Native texture ${frameNode} mip chain starts at ${firstLevel?.width} x ${firstLevel?.height}, not its Engine.Texture USize x VSize ${size.width} x ${size.height} shifted by firstMip ${chain.firstMip}.`);
  }
  const levels = await Promise.all(chain.levels.map(async level => ({
    width: level.width,
    height: level.height,
    data: await cachedPromise(mipLevels, pinnedResourceKey(level.path, level.sha256, level.bytes), () => loadMipLevelBytes(level, signal)),
  })));
  return { format: chain.format, levels };
}

export async function fetchNativeMaterialProgram(materialId: string, signal: AbortSignal): Promise<MaterialProgram> {
  const programBytes = await fetchPinnedBytes(nativeMaterialProgramPath(materialId), materialId, maximumProgramBytes, signal);
  const parsed = decodeUtf8Json(programBytes, () => new MaterialProgramError(`Material program ${materialId} is not UTF-8 JSON.`));
  return parseMaterialProgram(parsed);
}

async function loadMaterialWithCaches(materialId: string, signal: AbortSignal, caches: MaterialResourceCaches): Promise<LoadedNativeMaterial> {
  const program = await fetchNativeMaterialProgram(materialId, signal);
  const plan = compileMaterialStagePlan(program);
  const texturePixels = new Map<string, NativeStorePngPixels>();
  const textureMipChains = new Map<string, LoadedTextureMipChain>();
  if (plan.status === "compiled") {
    const frames = plan.samplers.flatMap(sampler =>
      sampler.frameImages.map((image, frameIndex) => ({
        image,
        frameNode: sampler.frameNodes[frameIndex]!,
        size: sampler.frameSizes[frameIndex]!,
      })));
    const loadedFrames = await settleAllInOrder(frames.map(async ({ image, frameNode, size }) => {
      const checkedPixels = async (): Promise<NativeStorePngPixels> => {
        const pixels = await cachedPromise(caches.textures, pinnedResourceKey(image.path, image.sha256, image.bytes), () => loadTextureImage(image, signal));
        if (pixels.width !== size.width || pixels.height !== size.height) {
          throw new NativeMaterialLoadError(`Native texture ${frameNode} decodes to ${pixels.width} x ${pixels.height}, not its Engine.Texture USize x VSize ${size.width} x ${size.height}.`);
        }
        return pixels;
      };
      const mipChain = image.mips ? loadTextureMipChain(image.mips, frameNode, size, signal, caches.mipLevels) : Promise.resolve(null);
      const [pixels, loadedMipChain] = await settlePairInOrder(checkedPixels(), mipChain);
      return { sha256: image.sha256, pixels, loadedMipChain };
    }));
    for (const { sha256: imageSha256, pixels, loadedMipChain } of loadedFrames) {
      if (!texturePixels.has(imageSha256)) texturePixels.set(imageSha256, pixels);
      if (loadedMipChain !== null && !textureMipChains.has(imageSha256)) textureMipChains.set(imageSha256, loadedMipChain);
    }
  }
  signal.throwIfAborted();
  return { materialId, program, plan, texturePixels, textureMipChains };
}

export async function loadNativeMaterial(materialId: string, signal: AbortSignal): Promise<LoadedNativeMaterial> {
  return loadMaterialWithCaches(materialId, signal, { textures: new Map(), mipLevels: new Map() });
}

export function createNativeMaterialLoader(): NativeMaterialLoader {
  const lifetime = new AbortController();
  const programs = new Map<string, Promise<LoadedNativeMaterial>>();
  const caches: MaterialResourceCaches = { textures: new Map(), mipLevels: new Map() };
  return {
    load(materialId, signal) {
      if (signal.aborted) return Promise.reject(signal.reason);
      if (lifetime.signal.aborted) return Promise.reject(lifetime.signal.reason);
      const pending = cachedPromise(programs, materialId, () => loadMaterialWithCaches(materialId, lifetime.signal, caches));
      return awaitWithSignal(pending, signal);
    },
    dispose() {
      if (lifetime.signal.aborted) return;
      lifetime.abort();
      programs.clear();
      caches.textures.clear();
      caches.mipLevels.clear();
    },
  };
}
