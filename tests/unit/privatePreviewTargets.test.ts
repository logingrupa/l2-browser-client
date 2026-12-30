import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  nativeTileManifestPath, nativeTileResourcePaths, privatePreviewCatalogPath, privatePreviewOrigin, privatePreviewStartTileId, privatePreviewWorldPath,
} from "../../scripts/private-preview-targets.mjs";
import { sandboxStartTileId } from "../../src/scene/world/selectedNativeTile";

const privatePreviewScriptPaths = [
  "scripts/private-preview.mjs",
  "scripts/private-preview-nginx-config.mjs",
  "scripts/check-private-preview.mjs",
  "scripts/check-private-preview-burst.mjs",
  "scripts/check-private-preview-external.mjs",
  "scripts/private-preview-tunnel.ps1",
];
const nodePrivatePreviewScriptPaths = privatePreviewScriptPaths.filter(scriptPath => scriptPath.endsWith(".mjs"));
const servedTileRecord = { id: "20_20", manifest: "/l2/tiles/de258c5ae8e355d8edb1550c2adf6f10edb0dfc79d850f131a14ab5dc4a47ec8/tile.json",
  manifestBytes: 10573, manifestSha256: "de258c5ae8e355d8edb1550c2adf6f10edb0dfc79d850f131a14ab5dc4a47ec8" };
const servedChunkRecord = { chunkId: "chunk-0-0", manifest: "/l2/maps/a4462ee0c4317f0644cec58fc1fd5cfde131f3539e7c67cdfe945485293a5b9f/native-tile-chunk-runtime/manifest.json",
  manifestBytes: 212501, manifestSha256: "a4462ee0c4317f0644cec58fc1fd5cfde131f3539e7c67cdfe945485293a5b9f" };
const servedResourceRecord = { kind: "bsp-visibility", manifest: "/l2/maps/2c35788753f18174138fc3de743978b20a49ed8e0d42aed2608c7a9ec6aa077a/native-tile-bsp-visibility/asset.json",
  manifestBytes: 4979, manifestSha256: "2c35788753f18174138fc3de743978b20a49ed8e0d42aed2608c7a9ec6aa077a" };
const servedCatalog = { tiles: [servedTileRecord] };
const servedTileManifest = { tileId: "20_20", chunks: [servedChunkRecord, servedChunkRecord], resources: [servedResourceRecord] };

describe("private preview targets", () => {
  it("opens the native sandbox world through the code-built route", () => {
    expect(privatePreviewWorldPath).toBe("/");
    expect(privatePreviewCatalogPath).toBe("/l2/catalog.json");
    expect(privatePreviewOrigin).toBe("https://l2.kingdom.lv");
  });

  it("leaves no preview script on the retired authored route or Editor scene", () => {
    for (const scriptPath of privatePreviewScriptPaths) {
      const scriptText = readFileSync(scriptPath, "utf8");
      expect(scriptText, scriptPath).not.toMatch(/authored=1|native-world\.babylon|\/scene\//);
    }
  });

  it("reads the world route from the shared target module in every Node preview script", () => {
    for (const scriptPath of nodePrivatePreviewScriptPaths) {
      expect(readFileSync(scriptPath, "utf8"), scriptPath).toContain("./private-preview-targets.mjs");
    }
  });

  it("reports the native sandbox world URL from the tunnel connector", () => {
    expect(readFileSync("scripts/private-preview-tunnel.ps1", "utf8")).toContain(`url='${privatePreviewOrigin}${privatePreviewWorldPath}'`);
  });

  it("opens the same start tile as the sandbox route", () => {
    expect(privatePreviewStartTileId).toBe(sandboxStartTileId);
  });

  it("lists the served start tile manifest, its chunk manifests and its resource manifests once each", () => {
    const tileManifestPath = nativeTileManifestPath(servedCatalog, "20_20");
    expect(tileManifestPath).toBe(servedTileRecord.manifest);
    expect(nativeTileResourcePaths("20_20", tileManifestPath, servedTileManifest)).toEqual([
      servedTileRecord.manifest, servedChunkRecord.manifest, servedResourceRecord.manifest,
    ]);
  });

  it("refuses a missing, repeated or unhashed start tile record before any manifest is read", () => {
    expect(() => nativeTileManifestPath({ tiles: [] }, "20_20")).toThrow("The served native catalog must list tile 20_20 once.");
    expect(() => nativeTileManifestPath({ tiles: [servedTileRecord, servedTileRecord] }, "20_20")).toThrow("The served native catalog must list tile 20_20 once.");
    expect(() => nativeTileManifestPath({ tiles: [{ ...servedTileRecord, manifestSha256: "../.assets" }] }, "20_20"))
      .toThrow("Native catalog tile 20_20 has no valid manifest hash.");
    expect(() => nativeTileManifestPath({ tiles: [{ ...servedTileRecord, manifest: "/../.assets/private-preview/access-key" }] }, "20_20"))
      .toThrow("Native catalog tile 20_20 manifest path is not hash-addressed.");
    expect(() => nativeTileManifestPath({ tiles: [{ ...servedTileRecord, manifest: "/l2/tiles/other/tile.json" }] }, "20_20"))
      .toThrow("Native catalog tile 20_20 manifest path is not hash-addressed.");
  });

  it("refuses a tile manifest that names another tile or lists a chunk outside the hash-addressed store", () => {
    expect(() => nativeTileResourcePaths("20_20", servedTileRecord.manifest, { ...servedTileManifest, tileId: "20_21" }))
      .toThrow("Native tile manifest does not name tile 20_20.");
    expect(() => nativeTileResourcePaths("20_20", servedTileRecord.manifest,
      { ...servedTileManifest, chunks: [{ ...servedChunkRecord, manifest: `/l2/maps/${servedChunkRecord.manifestSha256}/../../catalog.json` }] }))
      .toThrow("Native tile 20_20 chunk manifest path is not hash-addressed.");
  });

  it("lists the burst check resources from the catalog and tile manifest the dev server answers", () => {
    const burstScriptText = readFileSync("scripts/check-private-preview-burst.mjs", "utf8");
    expect(burstScriptText).toContain("fetch(`http://127.0.0.1:${devServerPort}${urlPath}`");
    expect(burstScriptText).toContain("const catalogBytes = await devServerBytes(privatePreviewCatalogPath);");
    expect(burstScriptText).toContain("const tileManifestPath = nativeTileManifestPath(catalog, privatePreviewStartTileId);");
    expect(burstScriptText).toContain("JSON.parse(await devServerBytes(tileManifestPath))");
    expect(burstScriptText).not.toMatch(/public\/l2|readFile\([^)]*public|catalog\.sections/);
  });
});
