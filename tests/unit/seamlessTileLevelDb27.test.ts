import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { chunkOwnsPosition } from "../../src/scene/world/movement/core/collisionCellOwnership";
import { currentSeamlessTileId, seamlessTableTileId } from "../../src/scene/world/seamlessTileLevel";
import {
  seamlessMapAssertExpressions, seamlessMapIndexOf, SEAMLESS_TILE_LEVEL_CONSTANTS, type SeamlessMapIndex,
} from "../../src/shared/seamlessMapIndex";
import {
  db27FixtureUrl, db27LiveSamples, db27Manifest, db27Sources, db27TileIndex, float32OfBits, float64OfBits, sourcePositionOfBits,
} from "../support/db27Fixtures";

const receivingTileId = "receiving-level";
const fallbackLabel = "THIS_LEVEL (fallback)";
const loadedSeamTiles: ReadonlySet<string> = new Set(["20_20", "20_21"]);
const { fixtures, readinessGateTests, eastSeamWith21_20Loaded, bothAxesOutOfBoundsOrderCheck } = db27TileIndex.replay;
const sha256Of = (name: string) => createHash("sha256").update(readFileSync(db27FixtureUrl(name))).digest("hex");
const positionOf = (xF32Hex: string, yF32Hex: string) => ({ x: float32OfBits(xF32Hex), y: float32OfBits(yF32Hex), z: 0 });
const indexOf = (xF32Hex: string, yF32Hex: string) => {
  const { x, y } = seamlessMapIndexOf(float32OfBits(xF32Hex), float32OfBits(yF32Hex), { x: 0, y: 0 } satisfies SeamlessMapIndex);
  return [x, y];
};
const tileIdOfLabel = (label: string) => label === fallbackLabel ? receivingTileId : label.replace("LEVEL_", "");

describe("DB-27 fixtures", () => {
  it("pins each copied REA file by its manifest sha256 and the manifest by its own sha256", () => {
    expect(db27Sources).toMatchObject({ commit: "620999dc022e8604f67874e815e26b885ea2980a",
      manifestSha256: "e300891546256d2d2bf9549413e7e0e15eb2c360e76ab6b8f4d842c6fee23335" });
    expect(sha256Of(db27Sources.manifest)).toBe(db27Sources.manifestSha256);
    expect(db27Manifest.commit).toBe(db27Sources.commit);
    expect(db27Sources.files).toEqual({ "tile-index.json": "a461b016950a2d01a2e30d82fdaac79a65943cd824f6a584aa72b6def76cc57b",
      "live-seam.json": "da389f1eb5e5d3b737431e223ec05b3b048893d5bf7e74a73cec5a900ad098d4",
      "model-replay.json": "35c2fd7c8442743f7e2c1398c2a91db6ec58bbc05d645e94310e5aba58533ba1" });
    for (const [name, sha256] of Object.entries(db27Sources.files)) {
      expect(sha256Of(name), name).toBe(sha256);
      expect(db27Manifest.files.find(entry => entry.file === name)?.sha256, name).toBe(sha256);
    }
  });
});

describe("GetSWMapXY and GetCurrentSWLevel (DB-27 tile-index.json)", () => {
  it("takes its offsets, scale and bias from the binary64 constants REA read from Engine.dll", () => {
    const constantsByName = new Map(db27TileIndex.binaryPins.constants.map(constant => [constant.name, constant]));
    const rows = { x_offset_360448: SEAMLESS_TILE_LEVEL_CONSTANTS.xOffset, y_offset_294912: SEAMLESS_TILE_LEVEL_CONSTANTS.yOffset,
      scale_inv_32768: SEAMLESS_TILE_LEVEL_CONSTANTS.scale, tile_bias_9: SEAMLESS_TILE_LEVEL_CONSTANTS.bias };
    for (const [name, row] of Object.entries(rows)) {
      const pinned = constantsByName.get(name)!;
      expect(row.value, name).toBe(float64OfBits(pinned.u64Hex));
      expect(row.provenance).toContain(pinned.va);
      expect(row.status).toBe("confirmed-interlude");
    }
    expect(SEAMLESS_TILE_LEVEL_CONSTANTS.tableSide.value).toBe(100);
    expect(db27TileIndex.binaryPins.assertStrings.slice(0, 2).map(entry => entry.text)).toEqual([seamlessMapAssertExpressions.x, seamlessMapAssertExpressions.y]);
  });

  it("replays all 26 fixtures: the native index, the X-then-Y asserts, and the level returned with 20_20 and 20_21 ready", () => {
    expect(fixtures).toHaveLength(26);
    expect(fixtures.filter(fixture => fixture.category === "outside_table_assert")).toHaveLength(4);
    for (const fixture of fixtures) {
      const { input, normalRuntimeCw027f: native } = fixture;
      if (native.getCurrentSWLevel.asserted) {
        expect(() => indexOf(input.xF32Hex, input.yF32Hex), fixture.name).toThrow(RangeError);
        expect(() => indexOf(input.xF32Hex, input.yF32Hex), fixture.name).toThrow(native.getCurrentSWLevel.assert!.expr);
        continue;
      }
      expect(indexOf(input.xF32Hex, input.yF32Hex), fixture.name).toEqual(native.getSWMapXY);
      expect(currentSeamlessTileId(positionOf(input.xF32Hex, input.yF32Hex), loadedSeamTiles, receivingTileId), fixture.name)
        .toBe(tileIdOfLabel(native.getCurrentSWLevel.returnedLabel!));
    }
  });

  it("gives each in-table fixture to a chunk of the native tile and to no chunk of its four neighbours, except the double-wide index 0 no terrain spans (DB-28 chunk ownership)", () => {
    const tileEdge = 32768, chunkEdge = 8192;
    const ownershipsOfTile = (tileX: number, tileY: number) => Array.from({ length: 16 }, (_, index) => {
      const minimumX = (tileX - 20) * tileEdge + (index % 4) * chunkEdge, minimumY = (tileY - 18) * tileEdge + Math.floor(index / 4) * chunkEdge;
      return { minimumX, minimumY, maximumX: minimumX + chunkEdge, maximumY: minimumY + chunkEdge };
    });
    const ownedIn = (tileX: number, tileY: number, x: number, y: number) => ownershipsOfTile(tileX, tileY).filter(ownership => chunkOwnsPosition(ownership, x, y)).length;
    const inTable = fixtures.filter(fixture => !fixture.normalRuntimeCw027f.getCurrentSWLevel.asserted && fixture.category !== "double_wide_zero_tile");
    expect(inTable).toHaveLength(20);
    for (const fixture of inTable) {
      const x = float32OfBits(fixture.input.xF32Hex), y = float32OfBits(fixture.input.yF32Hex);
      const [tileX, tileY] = fixture.normalRuntimeCw027f.getSWMapXY;
      expect(ownedIn(tileX, tileY, x, y), fixture.name).toBe(1);
      for (const [stepX, stepY] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) expect(ownedIn(tileX + stepX, tileY + stepY, x, y), fixture.name).toBe(0);
    }
  });

  it("checks X before Y when both axes leave the table", () => {
    const { input, assert, provesXCheckedBeforeY } = bothAxesOutOfBoundsOrderCheck;
    expect(provesXCheckedBeforeY).toBe(true);
    expect(() => indexOf(input.xF32Hex, input.yF32Hex)).toThrow(assert.expr);
    expect(assert.expr).toBe(seamlessMapAssertExpressions.x);
  });

  it("returns the receiving level for a slot that is not ready and the slot level once it is, as the five readiness gate tests do", () => {
    const inside20_20 = positionOf("0x46ffffff", "0x47a00000");
    expect(readinessGateTests).toHaveLength(5);
    for (const gate of readinessGateTests) {
      const ready: ReadonlySet<string> = gate.name.endsWith("returns_slot") ? new Set(["20_20"]) : new Set();
      expect(currentSeamlessTileId(inside20_20, ready, receivingTileId), gate.name).toBe(tileIdOfLabel(gate.returnedLabel));
    }
  });

  it("flips to a ready 21_20 exactly at X 0x47000000", () => {
    const ready: ReadonlySet<string> = new Set(["20_20", "21_20"]);
    const levelAt = (xF32Hex: string) => currentSeamlessTileId(positionOf(xF32Hex, "0x47a00000"), ready, receivingTileId);
    expect([levelAt("0x46ffffff"), levelAt("0x47000000"), levelAt("0x47000001")])
      .toEqual([eastSeamWith21_20Loaded.xBelow1Ulp, eastSeamWith21_20Loaded.xExact32768, eastSeamWith21_20Loaded.xAbove1Ulp].map(tileIdOfLabel));
  });

  it("puts the live camera in 20_20 and the live pawn in 20_21, and the table read skips readiness and misses an unloaded tile", () => {
    for (const sample of db27LiveSamples) {
      expect(seamlessTableTileId(sourcePositionOfBits(sample.cameraXYZ), loadedSeamTiles)).toBe("20_20");
      expect(seamlessTableTileId(sourcePositionOfBits(sample.scenePawnXYZ), loadedSeamTiles)).toBe("20_21");
      expect(seamlessTableTileId(sourcePositionOfBits(sample.scenePawnXYZ), new Set(["20_20"]))).toBeNull();
    }
  });
});
