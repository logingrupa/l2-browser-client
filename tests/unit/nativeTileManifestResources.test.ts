import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { nativeTileResourceKinds, parseNativeTileManifest } from "../../src/scene/world/nativeTileManifest";
import { nativeTileResourceKindRules, parseNativeTileResourceKindRules } from "../../src/scene/world/nativeTileManifestVocabulary";

interface VocabularyResourceKind {
  readonly kind: string;
  readonly pathTemplate: string;
  readonly repeatable: boolean;
}

const vocabularyDocument = (resourceKinds: readonly unknown[]) => ({ schemaVersion: 2, listVersion: 1, resourceKinds, maskUvRules: [] });

const mapSha256 = "c".repeat(64);
const visibilitySha256 = "7".repeat(64);
const collisionSha256 = "9".repeat(64);
const tileManifestVocabularyPath = join(process.cwd(), "recipes", "world", "tile-manifest-vocabulary.json");

function tileManifest(resources: readonly unknown[]) {
  return {
    kind: "native-tile-runtime", schemaVersion: 1, tileId: "20_21", sourceMap: "maps/20_21.unr", sourceSha256: mapSha256,
    frame: { terrainInfo: "20_21.TerrainInfo0", location: [0, 0, 0], terrainScale: [1, 1, 1] },
    anchor: { playerStart: "20_21.PlayerStart0", location: [0, 0, 0] },
    chunks: [{ chunkId: "chunk-0-0", manifest: `/l2/maps/${"1".repeat(64)}/native-tile-chunk-runtime/manifest.json`, manifestSha256: "1".repeat(64),
      manifestBytes: 100 }],
    resources, gaps: [],
  };
}

const bspVisibility = { kind: "bsp-visibility", manifest: `/l2/maps/${visibilitySha256}/native-tile-bsp-visibility/asset.json`,
  manifestSha256: visibilitySha256, manifestBytes: 2000 };
const collision = { kind: "native-tile-collision", manifest: `/l2/maps/${collisionSha256}/native-tile-collision/asset.json`,
  manifestSha256: collisionSha256, manifestBytes: 1000 };

const emittersSha256 = "5".repeat(64);
const mapEmitters = { kind: "map-emitters", manifest: `/l2/map-emitters/${emittersSha256}/tile-emitters.json`, manifestSha256: emittersSha256,
  manifestBytes: 900 };

const worldAudio = ["a", "b"].map(character => ({ kind: "world-audio", manifest: `/l2/world-audio/${character.repeat(64)}/manifest.json`,
  manifestSha256: character.repeat(64), manifestBytes: 700 }));
const skySha256 = "d".repeat(64);
const sky = { kind: "sky", manifest: `/l2/skies/${skySha256}/manifest.json`, manifestSha256: skySha256, manifestBytes: 3716 };

describe("native tile manifest resources", () => {
  it("accepts one world-audio resource per written audio manifest, never the same manifest twice, and refuses a tile sky resource", () => {
    expect(parseNativeTileManifest(tileManifest(worldAudio)).resources.map(resource => resource.kind)).toEqual(["world-audio", "world-audio"]);
    expect(() => parseNativeTileManifest(tileManifest([sky]))).toThrow(/sky/);
    expect(() => parseNativeTileManifest(tileManifest([worldAudio[0], worldAudio[0]]))).toThrow(/lists the resource \/l2\/world-audio\/a{64}\/manifest\.json twice/);
  });

  it("reads exactly the resource kinds, path templates and repeatable flags of the tile manifest vocabulary the Python validator reads", () => {
    const vocabulary = JSON.parse(readFileSync(tileManifestVocabularyPath, "utf8")) as { readonly resourceKinds: readonly VocabularyResourceKind[] };
    expect([...nativeTileResourceKinds].sort()).toEqual(vocabulary.resourceKinds.map(entry => entry.kind).sort());
    expect(vocabulary.resourceKinds.map(entry => [entry.kind, nativeTileResourceKindRules.get(entry.kind)]))
      .toEqual(vocabulary.resourceKinds.map(entry => [entry.kind, { pathTemplate: entry.pathTemplate, repeatable: entry.repeatable }]));
  });

  it("takes a kind, its path and its repeatability from the vocabulary document", () => {
    const weather = { kind: "weather", pathTemplate: "/l2/weather/<sha256>/tile-weather.json", repeatable: true };
    const rules = parseNativeTileResourceKindRules(vocabularyDocument([weather]));
    expect(rules.get("weather")).toEqual({ pathTemplate: weather.pathTemplate, repeatable: true });
    expect(rules.has("movers")).toBe(false);
  });

  it.each([
    ["an older schema", { ...vocabularyDocument([]), schemaVersion: 1 }, /must hold schemaVersion 2/],
    ["a bare kind name", vocabularyDocument(["movers"]), /must hold a kind, a \/l2\/ pathTemplate/],
    ["a template outside /l2/", vocabularyDocument([{ kind: "movers", pathTemplate: "/etc/<sha256>.json", repeatable: false }]), /pathTemplate/],
    ["a template without its hash", vocabularyDocument([{ kind: "movers", pathTemplate: "/l2/movers.json", repeatable: false }]), /pathTemplate/],
    ["a repeatable flag that is not a boolean", vocabularyDocument([{ kind: "movers", pathTemplate: "/l2/<sha256>.json", repeatable: 1 }]), /repeatable flag/],
    ["a kind listed twice", vocabularyDocument([{ kind: "movers", pathTemplate: "/l2/<sha256>.json", repeatable: false },
      { kind: "movers", pathTemplate: "/l2/<sha256>.json", repeatable: false }]), /lists resource kind movers twice/],
  ])("refuses a vocabulary with %s", (_case, document, message) => {
    expect(() => parseNativeTileResourceKindRules(document)).toThrow(message);
  });

  it("accepts one collision-tree resource per pinned tree asset and refuses one outside the tree folder", () => {
    const trees = ["1", "2"].map(character => ({ kind: "collision-tree", manifest: `/l2/static-mesh-collision-trees/${character.repeat(64)}/asset.json`,
      manifestSha256: character.repeat(64), manifestBytes: 600 }));
    expect(parseNativeTileManifest(tileManifest([collision, ...trees])).resources.map(resource => resource.kind))
      .toEqual(["native-tile-collision", "collision-tree", "collision-tree"]);
    expect(() => parseNativeTileManifest(tileManifest([{ ...trees[0], manifest: `/l2/maps/${"1".repeat(64)}/native-tile-collision/asset.json` }])))
      .toThrow(/collision-tree resource must be \/l2\/static-mesh-collision-trees\/<sha256>\/asset\.json with its SHA-256/);
  });

  it("accepts one pinned map-emitters manifest and refuses it at another path", () => {
    expect(parseNativeTileManifest(tileManifest([bspVisibility, collision, mapEmitters])).resources.map(resource => resource.kind))
      .toEqual(["bsp-visibility", "native-tile-collision", "map-emitters"]);
    expect(() => parseNativeTileManifest(tileManifest([{ ...mapEmitters, manifest: `/l2/maps/${emittersSha256}/tile-emitters.json` }])))
      .toThrow(/map-emitters resource must be \/l2\/map-emitters\/<sha256>\/tile-emitters\.json with its SHA-256/);
  });

  it("accepts one surface-materials listing beside the native-materials programs and refuses it at another path or twice", () => {
    const listingSha256 = "f".repeat(64);
    const surfaceMaterials = { kind: "surface-materials", manifest: `/l2/native-materials/surface-materials-${listingSha256}.json`,
      manifestSha256: listingSha256, manifestBytes: 640 };
    expect(parseNativeTileManifest(tileManifest([bspVisibility, surfaceMaterials])).resources.map(resource => resource.kind))
      .toEqual(["bsp-visibility", "surface-materials"]);
    expect(() => parseNativeTileManifest(tileManifest([surfaceMaterials, surfaceMaterials]))).toThrow(/lists more than one surface-materials resource/);
    expect(() => parseNativeTileManifest(tileManifest([{ ...surfaceMaterials, manifest: `/l2/native-materials/${listingSha256}/listing.json` }])))
      .toThrow(/surface-materials resource must be \/l2\/native-materials\/surface-materials-<sha256>\.json with its SHA-256/);
  });

  it("accepts one pinned bsp-visibility typed payload beside the collision resource", () => {
    expect(parseNativeTileManifest(tileManifest([bspVisibility, collision])).resources.map(resource => resource.kind))
      .toEqual(["bsp-visibility", "native-tile-collision"]);
  });

  it("refuses a second bsp-visibility record, a collision path under the visibility kind and an unknown kind", () => {
    expect(() => parseNativeTileManifest(tileManifest([bspVisibility, bspVisibility]))).toThrow(/lists more than one bsp-visibility resource/);
    expect(() => parseNativeTileManifest(tileManifest([{ ...collision, kind: "bsp-visibility" }])))
      .toThrow(/bsp-visibility resource must be \/l2\/maps\/<sha256>\/native-tile-bsp-visibility\/asset\.json with its SHA-256/);
    expect(() => parseNativeTileManifest(tileManifest([{ ...bspVisibility, kind: "toString" }])))
      .toThrow(/resource kind "toString" is not in the tile manifest vocabulary/);
  });

  it("accepts one pinned lighting typed payload and refuses a second one or a visibility path under the lighting kind", () => {
    const lightingSha256 = "e".repeat(64);
    const lighting = { kind: "lighting", manifest: `/l2/maps/${lightingSha256}/native-tile-lighting/asset.json`, manifestSha256: lightingSha256,
      manifestBytes: 4000 };
    expect(parseNativeTileManifest(tileManifest([bspVisibility, lighting])).resources.map(resource => resource.kind))
      .toEqual(["bsp-visibility", "lighting"]);
    expect(() => parseNativeTileManifest(tileManifest([lighting, lighting]))).toThrow(/lists more than one lighting resource/);
    expect(() => parseNativeTileManifest(tileManifest([{ ...bspVisibility, kind: "lighting" }])))
      .toThrow(/lighting resource must be \/l2\/maps\/<sha256>\/native-tile-lighting\/asset\.json with its SHA-256/);
  });

  it("refuses a resource whose byte length is not a whole number from 1 to 128 MiB", () => {
    for (const manifestBytes of [0, 128 * 1024 * 1024 + 1, 1.5]) {
      expect(() => parseNativeTileManifest(tileManifest([{ ...mapEmitters, manifestBytes }])))
        .toThrow(/map-emitters resource manifestBytes must be a whole number from 1 to 134217728/);
    }
  });
});
