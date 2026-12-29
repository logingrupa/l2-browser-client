import { waitUnlessAborted } from "../../shared/sharedLoadCache";
import { sha256 } from "../package/readAssetPackage";
import { nativeResourceUrl } from "./nativeResourceUrl";
import { NATIVE_STORE_LANE_CATALOG_SHA256_HEADER } from "./nativeStoreLaneCatalogHeader";

const nativeCatalogPath = "/l2/catalog.json";

export class NativeStoreNotStagedError extends Error {
  constructor() {
    super(`Native asset store not staged: ${nativeCatalogPath} is missing. Stage it from the main checkout.`);
    this.name = "NativeStoreNotStagedError";
  }
}

export interface NativeCatalog {
  readonly schemaVersion: 1;
  readonly models: readonly unknown[];
  readonly textures: readonly unknown[];
  readonly npcProfiles: readonly unknown[];
  readonly playerProfiles: readonly unknown[];
  readonly combatAudio: readonly unknown[];
  readonly effectComponents: readonly unknown[];
  readonly tables: readonly unknown[];
  readonly windows: readonly unknown[];
  readonly tiles: readonly unknown[];
  readonly materialPrograms: readonly unknown[];
  readonly fonts: readonly unknown[];
  readonly environments: readonly unknown[];
  readonly skies: readonly unknown[];
  readonly sourceCatalogSha256?: string;
  readonly servedCatalogSha256: string;
  readonly laneCatalogSha256: string | null;
}

const htmlFallbackPage = /^\s*(?:<!doctype html|<html)/i;
const sha256Pattern = /^[a-f0-9]{64}$/;
const sharedCatalogReadsByFetchResource = new WeakMap<typeof fetch, Promise<NativeCatalog>>();

function invalidCatalog(): Error {
  return new Error("Native asset catalog is invalid.");
}

function parseCatalogBody(body: string): unknown {
  try { return JSON.parse(body); }
  catch { throw invalidCatalog(); }
}

function decodeCatalogBytes(bytes: Uint8Array): string {
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { throw invalidCatalog(); }
}

type OptionalCatalogSliceName = Exclude<keyof NativeCatalog, "schemaVersion" | "models" | "sourceCatalogSha256" | "servedCatalogSha256" | "laneCatalogSha256">;

function optionalCatalogSlice(catalog: Record<string, unknown>, name: OptionalCatalogSliceName): readonly unknown[] {
  const slice = catalog[name];
  if (slice === undefined) return [];
  if (!Array.isArray(slice)) throw invalidCatalog();
  return slice;
}

function optionalSourceCatalogSha256(catalog: Record<string, unknown>): { readonly sourceCatalogSha256?: string } {
  const sourceCatalogSha256 = catalog.sourceCatalogSha256;
  if (sourceCatalogSha256 === undefined) return {};
  if (typeof sourceCatalogSha256 !== "string" || !sha256Pattern.test(sourceCatalogSha256)) throw invalidCatalog();
  return { sourceCatalogSha256 };
}

function attestedLaneCatalogSha256(headers: Headers): string | null {
  const laneCatalogSha256 = headers.get(NATIVE_STORE_LANE_CATALOG_SHA256_HEADER);
  if (laneCatalogSha256 === null) return null;
  if (!sha256Pattern.test(laneCatalogSha256)) {
    throw new Error(`Native asset catalog is invalid: its ${NATIVE_STORE_LANE_CATALOG_SHA256_HEADER} header ${JSON.stringify(laneCatalogSha256)} is not 64 lowercase hex digits.`);
  }
  return laneCatalogSha256;
}

function validateNativeCatalog(input: unknown, servedCatalogSha256: string, laneCatalogSha256: string | null): NativeCatalog {
  if (typeof input !== "object" || input === null || Array.isArray(input)) throw invalidCatalog();
  const catalog = input as Record<string, unknown>;
  if (catalog.schemaVersion !== 1 || !Array.isArray(catalog.models)) throw invalidCatalog();
  return { schemaVersion: 1, models: catalog.models,
    textures: optionalCatalogSlice(catalog, "textures"), npcProfiles: optionalCatalogSlice(catalog, "npcProfiles"),
    playerProfiles: optionalCatalogSlice(catalog, "playerProfiles"), combatAudio: optionalCatalogSlice(catalog, "combatAudio"),
    effectComponents: optionalCatalogSlice(catalog, "effectComponents"), tables: optionalCatalogSlice(catalog, "tables"),
    windows: optionalCatalogSlice(catalog, "windows"), tiles: optionalCatalogSlice(catalog, "tiles"),
    materialPrograms: optionalCatalogSlice(catalog, "materialPrograms"), fonts: optionalCatalogSlice(catalog, "fonts"),
    environments: optionalCatalogSlice(catalog, "environments"), skies: optionalCatalogSlice(catalog, "skies"),
    ...optionalSourceCatalogSha256(catalog), servedCatalogSha256, laneCatalogSha256 };
}

async function fetchNativeCatalog(fetchResource: typeof fetch): Promise<NativeCatalog> {
  const response = await fetchResource(nativeResourceUrl(nativeCatalogPath));
  if (response.status === 404) throw new NativeStoreNotStagedError();
  if (!response.ok) throw new Error(`Native asset catalog returned HTTP ${response.status}.`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  const body = decodeCatalogBytes(bytes);
  if (htmlFallbackPage.test(body)) throw new NativeStoreNotStagedError();
  const catalog = parseCatalogBody(body);
  const servedCatalogSha256 = await sha256(bytes);
  return validateNativeCatalog(catalog, servedCatalogSha256, attestedLaneCatalogSha256(response.headers));
}

function sharedCatalogRead(fetchResource: typeof fetch): Promise<NativeCatalog> {
  const knownRead = sharedCatalogReadsByFetchResource.get(fetchResource);
  if (knownRead) return knownRead;
  const catalogRead = fetchNativeCatalog(fetchResource);
  sharedCatalogReadsByFetchResource.set(fetchResource, catalogRead);
  catalogRead.catch(() => {
    if (sharedCatalogReadsByFetchResource.get(fetchResource) === catalogRead) sharedCatalogReadsByFetchResource.delete(fetchResource);
  });
  return catalogRead;
}

export function forgetSharedNativeCatalogRead(fetchResource: typeof fetch = fetch): void {
  sharedCatalogReadsByFetchResource.delete(fetchResource);
}

export async function readNativeCatalog(signal: AbortSignal, fetchResource: typeof fetch = fetch): Promise<NativeCatalog> {
  signal.throwIfAborted();
  return waitUnlessAborted(sharedCatalogRead(fetchResource), signal);
}

export async function readNativeCatalogUnlessNotStaged(signal: AbortSignal): Promise<NativeCatalog | null> {
  try { return await readNativeCatalog(signal); }
  catch (error) {
    if (error instanceof NativeStoreNotStagedError) return null;
    throw error;
  }
}
