import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildNativeCatalogIndex, itemCatalogKey, npcCatalogKey, skillCatalogKey, tileCatalogKey } from "../../src/assets/native/nativeCatalogIndex";
import { readNativeCatalog } from "../../src/assets/native/readNativeCatalog";
import { readAssetPackage, sha256 } from "../../src/assets/package/readAssetPackage";
import { storedPackage } from "../fixtures/assetPackageFixture";

const goldenFixtureRoot = "tests/fixtures/golden";
interface GoldenFixturePin { path: string; sha256: string; bytes: number }

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (typeof value === "object" && value !== null) {
    const entries = Object.entries(value as Record<string, unknown>).sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0);
    return `{${entries.map(([key, child]) => `${JSON.stringify(key)}:${canonicalJson(child)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function pinnedBytes(path: string, bytes: Uint8Array): Uint8Array {
  return path.endsWith(".json") ? new TextEncoder().encode(canonicalJson(JSON.parse(new TextDecoder().decode(bytes)))) : bytes;
}

async function goldenFixturePins(): Promise<GoldenFixturePin[]> {
  const lock = JSON.parse(new TextDecoder().decode(pinnedBytes("fixtures.lock.json", new Uint8Array(await readFile(`${goldenFixtureRoot}/fixtures.lock.json`))))) as { files: GoldenFixturePin[] };
  return lock.files;
}

async function readPinnedGoldenFixture(path: string): Promise<Uint8Array> {
  const pin = (await goldenFixturePins()).find(row => row.path === path);
  if (!pin) throw new Error(`Golden fixture ${path} is not pinned in fixtures.lock.json.`);
  const bytes = new Uint8Array(await readFile(`${goldenFixtureRoot}/${path}`));
  const canonical = pinnedBytes(path, bytes);
  expect(createHash("sha256").update(canonical).digest("hex")).toBe(pin.sha256);
  expect(canonical.length).toBe(pin.bytes);
  return bytes;
}

async function repackedWithManifest(path: string, editManifest: (manifest: Record<string, unknown>) => void): Promise<Uint8Array> {
  const original = await readAssetPackage(await readPinnedGoldenFixture(path));
  const manifest = structuredClone(original.manifest) as unknown as Record<string, unknown>;
  if (manifest.schemaVersion === 1) delete manifest.coordinates;
  editManifest(manifest);
  return storedPackage([{ name: "asset.json", bytes: new TextEncoder().encode(JSON.stringify(manifest)) },
    ...[...original.files].sort(([left], [right]) => left < right ? -1 : 1).map(([name, bytes]) => ({ name, bytes }))]);
}

const versionTwoSourcePath = { host: "SYNTHETIC-HOST", absolutePath: "C:/SyntheticClient/SyntheticFixture.ukx" };

function asVersionTwo(manifest: Record<string, unknown>): void {
  manifest.schemaVersion = 2;
  manifest.converterVersion = "c".repeat(64);
  (manifest.source as Record<string, unknown>).path = versionTwoSourcePath;
}

afterEach(() => vi.unstubAllGlobals());

describe("golden fixtures for the asset output contract", () => {
  it("lists every fixture once in sorted path order", async () => {
    const paths = (await goldenFixturePins()).map(row => row.path);
    expect(paths).toEqual([...paths].sort());
    expect(new Set(paths).size).toBe(paths.length);
    expect(paths).toEqual(["audio-v3.l2asset", "l2/catalog.json",
      "l2/maps/9b72bc07057c7db92dfb479c4a74135dfac8a5be276a0b52e359c141674f3c5d/native-tile-chunk-runtime/manifest.json",
      "l2/tables/cb5cd696271ad05fa5b6e55782f81d4cd2dbca3ec69b81958860a369276896e2/syntheticfixture.json",
      "l2/tiles/bda58735e24af8da075d8acc808efdb632711c9f5ea6fa60067a7ccbc5bde5ef/tile.json",
      "l2/windows/6ed18b1c35fedb7962c38aafacf0306df7f0dc25c7b888f647635737b6b86ac3/window.json",
      "model-v1.l2asset", "model-v3.l2asset", "reference-client-tree.lock.json"]);
  });

  it("reads a v3 model with right-handed Y-up metre coordinates, its client build and no converter or host fields", async () => {
    const { manifest } = await readAssetPackage(await readPinnedGoldenFixture("model-v3.l2asset"));
    expect(manifest.coordinates).toEqual({ unit: "metre", sourceUnitsPerMetre: 100, handedness: "right", upAxis: "Y",
      sourceToGltf: [.01, 0, 0, 0, 0, 0, .01, 0, 0, .01, 0, 0, 0, 0, 0, 1] });
    if (manifest.schemaVersion !== 3) throw new Error("Expected a v3 manifest.");
    const referenceLock = await readPinnedGoldenFixture("reference-client-tree.lock.json");
    expect(manifest.clientBuild.referenceTreeLockSha256).toBe(await sha256(pinnedBytes("reference-client-tree.lock.json", referenceLock)));
    expect(manifest.source).not.toHaveProperty("path");
    expect(manifest).not.toHaveProperty("converterVersion");
    expect(manifest.model).toEqual({ file: "model.glb" });
  });

  it("reads a v3 audio package without coordinates and a v1 model with normalised coordinates", async () => {
    const audio = await readAssetPackage(await readPinnedGoldenFixture("audio-v3.l2asset"));
    expect(audio.manifest.kind).toBe("audio");
    expect(audio.manifest.coordinates).toBeUndefined();
    const versionOne = await readAssetPackage(await readPinnedGoldenFixture("model-v1.l2asset"));
    expect(versionOne.manifest.schemaVersion).toBe(1);
    expect(versionOne.manifest.coordinates).toEqual({ unit: "metre", sourceUnitsPerMetre: 100, sourceToGltf: [.01, 0, 0, 0, 0, 0, .01, 0, 0, .01, 0, 0, 0, 0, 0, 1] });
    expect(versionOne.manifest.model?.file).toBe("model.glb");
  });

  it("still reads a v2 package with its source path and converter version until the reseal replaces it", async () => {
    const versionTwo = await readAssetPackage(await repackedWithManifest("model-v3.l2asset", asVersionTwo));
    expect(versionTwo.manifest.schemaVersion).toBe(2);
    if (versionTwo.manifest.schemaVersion !== 2) throw new Error("Expected a v2 manifest.");
    expect(versionTwo.manifest.source.path).toEqual(versionTwoSourcePath);
  });

  it.each(["model-v1.l2asset", "model-v3.l2asset", "audio-v3.l2asset"])("accepts the unedited repack of %s", async path => {
    const repacked = await readAssetPackage(await repackedWithManifest(path, () => {}));
    const original = await readAssetPackage(await readPinnedGoldenFixture(path));
    expect(repacked.manifest).toEqual(original.manifest);
  });

  const unsupportedSchemaMessage = "asset.json has an unsupported schema or asset kind.";
  const modelCoordinatesMessage = "asset.json v3 model needs coordinates in metres, right-handed, Y up, with a 16-number source transform.";
  const versionThreeIdentityMessage = "asset.json v3 holds no source.path and no converterVersion; the converter index record holds them.";
  it.each([
    ["schemaVersion 4", "model-v3.l2asset", unsupportedSchemaMessage, (manifest: Record<string, unknown>) => { manifest.schemaVersion = 4; }],
    ["schemaVersion 0", "model-v1.l2asset", unsupportedSchemaMessage, (manifest: Record<string, unknown>) => { manifest.schemaVersion = 0; }],
    ["left-handed coordinates", "model-v3.l2asset", modelCoordinatesMessage, (manifest: Record<string, unknown>) => { (manifest.coordinates as Record<string, unknown>).handedness = "left"; }],
    ["a v3 model without coordinates", "model-v3.l2asset", modelCoordinatesMessage, (manifest: Record<string, unknown>) => { delete manifest.coordinates; }],
    ["a v3 package without clientBuild", "audio-v3.l2asset", "asset.json v3 needs clientBuild with the tree lock and Engine.dll SHA-256.",
      (manifest: Record<string, unknown>) => { delete manifest.clientBuild; }],
    ["a v3 package with converterVersion", "audio-v3.l2asset", versionThreeIdentityMessage,
      (manifest: Record<string, unknown>) => { manifest.converterVersion = "a".repeat(64); }],
    ["a v3 package with source.path", "model-v3.l2asset", versionThreeIdentityMessage,
      (manifest: Record<string, unknown>) => { (manifest.source as Record<string, unknown>).path = versionTwoSourcePath; }],
    ["a v2 package without source.path", "audio-v3.l2asset", "asset.json v2 needs source.path with the converting host and absolute path.",
      (manifest: Record<string, unknown>) => { asVersionTwo(manifest); delete (manifest.source as Record<string, unknown>).path; }],
  ] as const)("rejects %s with its exact reason", async (_label, path, expectedMessage, editManifest) => {
    await expect(readAssetPackage(await repackedWithManifest(path, editManifest))).rejects.toHaveProperty("message", expectedMessage);
  });

  it("serves the fixture catalog through readNativeCatalog and indexes its synthetic skill, tile and etcitem keys", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => url === "/l2/coverage.json" ? new Response("missing", { status: 404 })
      : new Response((await readPinnedGoldenFixture(url.replace(/^\/l2\//, "l2/"))).slice())));
    const signal = new AbortController().signal;
    const catalog = await readNativeCatalog(signal);
    expect(catalog.models).toHaveLength(3);
    const index = await buildNativeCatalogIndex(catalog, signal);
    expect(index.lookup(skillCatalogKey(0, 1)).status).toBe("converted");
    expect(index.lookup(tileCatalogKey("00_00")).status).toBe("converted");
    expect(index.lookup(itemCatalogKey(0)).status).toBe("converted");
    expect(index.lookup(npcCatalogKey(1)).status).toBe("not-in-catalog");
  });
});
