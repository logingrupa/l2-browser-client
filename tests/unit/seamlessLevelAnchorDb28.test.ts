import { describe, expect, it } from "vitest";
import {
  advanceSeamlessAnchor, chooseSeamlessRequest, seamlessCatchUpMargin, seamlessCatchUpOffsets, seededSeamlessAnchor, SEAMLESS_LEVEL_ANCHOR_CONSTANTS,
  type SeamlessAnchorState,
} from "../../src/scene/world/seamlessLevelAnchor";
import { seamlessMapIndexOf } from "../../src/shared/seamlessMapIndex";
import { float32BitsOf, float32OfBits, float64OfBits, hexNumber } from "../support/db27Fixtures";
import { db28FileSha256, db28Manifest, db28Sources, db28Streaming, signedInt32OfBits, type Db28ChooserRow } from "../support/db28Fixtures";

const idlePair = ["0xffffffff", "0xffffffff"];

function anchorStateOf(row: Db28ChooserRow): SeamlessAnchorState {
  const [phaseX, phaseY] = row.anchorPhase.map(signedInt32OfBits) as [number, number];
  return { anchorX: float32OfBits(row.anchorXY[0]), anchorY: float32OfBits(row.anchorXY[1]), phaseX, phaseY, direction: null, primary: null, secondary: null };
}

const pawnOf = (row: { readonly pawnXY: readonly [string, string] }) => ({ x: float32OfBits(row.pawnXY[0]), y: float32OfBits(row.pawnXY[1]) });
const pairBits = (index: { x: number; y: number } | null) => index === null ? idlePair
  : [`0x${index.x.toString(16).padStart(8, "0")}`, `0x${index.y.toString(16).padStart(8, "0")}`];

function expectChooserRow(row: Db28ChooserRow, label: string): SeamlessAnchorState {
  const state = anchorStateOf(row);
  const pawn = pawnOf(row);
  expect(Object.values(seamlessMapIndexOf(pawn.x, pawn.y, { x: 0, y: 0 })), label).toEqual(row.tile.map(hexNumber));
  const queued = chooseSeamlessRequest(pawn, state);
  expect(queued, label).toBe(hexNumber(row.direction) !== 0);
  expect(state.direction ?? 0, label).toBe(hexNumber(row.direction));
  expect([pairBits(state.primary), pairBits(state.secondary)], label).toEqual(row.pendingPairs);
  return state;
}

describe("DB-28 fixtures", () => {
  it("pins each copied REA file by its manifest sha256 and the manifest by its own sha256", () => {
    expect(db28Sources).toMatchObject({ commit: "a389d400c73e68d5615efbd57a635a944a44df08",
      manifestSha256: "b79ddbceda9db222486e152e06cea46c8c3afd52061ff67e21f1900483aab002" });
    expect(db28FileSha256(db28Sources.manifest)).toBe(db28Sources.manifestSha256);
    expect(db28Manifest.commit).toBe(db28Sources.commit);
    for (const [name, sha256] of Object.entries(db28Sources.files)) {
      expect(db28FileSha256(name), name).toBe(sha256);
      expect(db28Manifest.files.find(entry => entry.name === name)?.sha256, name).toBe(sha256);
    }
  });
});

describe("AdjustTerrain chooser and anchor (DB-28 streaming.json)", () => {
  it("builds the catch-up margin 14848 from (8 - 0.75) * 32768 * 0.0625, with the Core default kept because stock l2.ini omits the key", () => {
    const { marginTileParts, marginTileSize, marginPartScale, maginotLine, anchorStep } = SEAMLESS_LEVEL_ANCHOR_CONSTANTS;
    expect([marginTileParts.value, marginTileSize.value, marginPartScale.value, anchorStep.value])
      .toEqual([float64OfBits("0x4020000000000000"), float64OfBits("0x40e0000000000000"), float64OfBits("0x3fb0000000000000"), float64OfBits("0x40c0000000000000")]);
    expect(db28Streaming.build).toMatchObject({ maginotIniKeyPresent: false, defaultBytes: "0000403f" });
    expect(maginotLine.value).toBe(float32OfBits("0x3f400000"));
    expect(float32BitsOf(seamlessCatchUpMargin)).toBe(db28Streaming.build.marginBits);
    expect(seamlessCatchUpMargin).toBe(14848);
  });

  it("requests 21_20 at the 20_20 east edge from an anchor seeded at the stock 20_20 TerrainInfo", () => {
    const terrain = db28Streaming.stockMaps.find(map => map.package === "20_20")!;
    expect(db28Streaming.chooserAtEdge.anchorXY).toEqual(terrain.xyzBits.slice(0, 2));
    expectChooserRow(db28Streaming.chooserAtEdge, "chooserAtEdge");
  });

  it("replays every chooser boundary: the strict 8192 test on each axis and the X-1, X+1, Y-1, Y+1 order", () => {
    expect(db28Streaming.chooserBoundaries).toHaveLength(12);
    db28Streaming.chooserBoundaries.forEach((row, index) => expectChooserRow(row, `boundary ${index} ${row.pawnXY.join(",")}`));
  });

  it("advances the anchor by 8192 and the phase to -1 after the east load, then the next idle pass requests nothing", () => {
    const state = expectChooserRow(db28Streaming.chooserAtEdge, "chooserAtEdge");
    advanceSeamlessAnchor(state);
    const { anchorAfter, phaseAfter } = db28Streaming.afterSuccessfulLoad;
    expect([float32BitsOf(state.anchorX), float32BitsOf(state.anchorY)]).toEqual(anchorAfter);
    expect([state.phaseX, state.phaseY]).toEqual(phaseAfter.map(signedInt32OfBits));
    expect([float32BitsOf(state.anchorX), float32BitsOf(state.anchorY)]).toEqual(db28Streaming.nextIdlePass.anchorXY);
    expectChooserRow(db28Streaming.nextIdlePass, "nextIdlePass");
  });

  it("steps the phase with truncating remainders: (p - 3) rem 4 + 2 on a positive step and (p + 2) rem 4 - 1 on a negative step", () => {
    const advancedPhase = (phase: number, direction: 0x02 | 0x01) => {
      const state: SeamlessAnchorState = { anchorX: 0, anchorY: 0, phaseX: phase, phaseY: 0, direction, primary: { x: 20, y: 20 }, secondary: { x: 20, y: 20 } };
      advanceSeamlessAnchor(state);
      return state.phaseX;
    };
    expect([-2, -1, 0, 1, 2, 3].map(phase => advancedPhase(phase, 0x02))).toEqual([1, 2, -1, 0, 1, 2]);
    expect([-2, -1, 0, 1, 2, 3].map(phase => advancedPhase(phase, 0x01))).toEqual([-1, 0, 1, 2, -1, 0]);
  });

  it("puts the negative fraction X -0.5 in tile 0x14 as GetSWMapXY truncates first", () => {
    const { xBits, yBits, tile } = db28Streaming.negativeFraction;
    expect(Object.values(seamlessMapIndexOf(float32OfBits(xBits), float32OfBits(yBits), { x: 0, y: 0 }))).toEqual(tile.map(hexNumber));
  });

  it("catches up only past the strict 14848 margin and asks for the pawn tile plus 21_20 at the edge", () => {
    for (const row of db28Streaming.purgeAndCatchupBoundaries.filter(entry => entry.predicate === "catchUp")) {
      const state: SeamlessAnchorState = { anchorX: float32OfBits(row.anchorXY![0]), anchorY: float32OfBits(row.anchorXY![1]), phaseX: 0, phaseY: 0,
        direction: 0x02, primary: { x: 21, y: 20 }, secondary: { x: 21, y: 20 } };
      expect(seamlessCatchUpOffsets(pawnOf(row), state).length > 0, row.pawnXY.join(",")).toBe(row.catchUp);
    }
    const idle = seededSeamlessAnchor({ x: 16384, y: 81920 });
    expect(seamlessCatchUpOffsets({ x: 16384, y: 81920 }, idle)).toBe(seamlessCatchUpOffsets({ x: 32000, y: 81920 }, idle));
    const state = expectChooserRow(db28Streaming.chooserAtEdge, "chooserAtEdge");
    const pawn = pawnOf(db28Streaming.chooserAtEdge), pawnTile = seamlessMapIndexOf(pawn.x, pawn.y, { x: 0, y: 0 });
    const caughtUp = seamlessCatchUpOffsets(pawn, state).map(offset => pairBits({ x: pawnTile.x + offset.x, y: pawnTile.y + offset.y }));
    expect(caughtUp).toEqual(db28Streaming.caughtUpTileCalls.map(call => call.tile));
  });
});
