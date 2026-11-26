import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { decodeFogInfos, type DecodedFogInfo } from "../../src/scene/world/lighting/tileFogInfoRecords";
import type { TileLightingRecords } from "../../src/scene/world/lighting/tileLightingRecords";
import { buildViewFogScene, type ViewFogTileRegistration, type ViewFogTileRole } from "../../src/scene/world/viewFogScene";
import { decodedFogWorkedCaseRecords, fogWorkedCaseTileRecords } from "../support/fogWorkedCaseFixture";
import { fogInfo9236Record } from "../support/tileLightingFixture";

interface Db25LevelActorSlots {
  readonly source: { readonly manifestSha256: string; readonly files: Record<string, string> };
  readonly levelActorSlots: Record<string, readonly { readonly actor: string; readonly slot: number; readonly exportIndex: number }[]>;
}

const db25 = JSON.parse(readFileSync(new URL("../fixtures/environment/main-view-fog-db25-fixtures.json", import.meta.url), "utf8")) as Db25LevelActorSlots;
const emptyRecords: TileLightingRecords = { zones: [], fogInfos: [], physicsVolumes: { volumes: [], levelDefault: { status: "spawned" }, spawnedDefault: { status: "unresolved", unresolvedField: "bDistanceFog" } } };

type TickFlagField = "bStatic" | "bDeleteMe" | "L2NeedTick";

function fogInfoRecordWith(exportIndex: number, levelActorSlot: number | null, authoredFlags: Partial<Record<TickFlagField, unknown>> = {}) {
  const record = fogInfo9236Record();
  const fields = record.fields.map(field => Object.hasOwn(authoredFlags, field.field)
    ? { ...field, provenance: "authored", declaringClass: "Engine.L2FogInfo", value: authoredFlags[field.field as TickFlagField] } : field);
  return { ...record, exportIndex, levelActorSlot, fields };
}

function fogInfoAt(exportIndex: number, levelActorSlot: number | null, authoredFlags: Partial<Record<TickFlagField, boolean>> = {}): DecodedFogInfo {
  const [decoded] = decodeFogInfos([fogInfoRecordWith(exportIndex, levelActorSlot, authoredFlags)]);
  return decoded!;
}

function tileOf(tileId: string, fogInfos: readonly DecodedFogInfo[], role: ViewFogTileRole = "view-tile"): ViewFogTileRegistration {
  return { tileId, role, records: { ...emptyRecords, fogInfos }, visibility: null };
}

const fogInfoListOf = (tiles: readonly ViewFogTileRegistration[], controllerLevelTileId = "20_21") => buildViewFogScene(tiles).fogInfoListFor(controllerLevelTileId);

const exportIndicesOf = (order: readonly { readonly exportIndex: number }[]) => order.map(entry => entry.exportIndex);

describe("scene view fog tick order inside a level (DB-25 Q6)", () => {
  it("lists each tile's L2FogInfo actors by Level Actors slot, not export order, and leaves out an actor the Actors array does not list", () => {
    const fogInfoList = fogInfoListOf([tileOf("20_21", [fogInfoAt(10, 7), fogInfoAt(11, 3), fogInfoAt(12, null), fogInfoAt(13, 5)]),
      tileOf("20_20", [fogInfoAt(20, 9), fogInfoAt(21, 1)], "resident-tile")]);
    expect(fogInfoList.listOrder).toEqual([{ tileId: "20_21", exportIndex: 11 }, { tileId: "20_21", exportIndex: 13 }, { tileId: "20_21", exportIndex: 10 },
      { tileId: "20_20", exportIndex: 21 }, { tileId: "20_20", exportIndex: 20 }]);
    expect(fogInfoList.localList.fogInfos.map(fogInfo => fogInfo.exportIndex)).toEqual([11, 13, 10, 21, 20]);
  });

  it("skips the unresolved reason of an actor the Actors array does not list, because it never ticks", () => {
    const unlisted: DecodedFogInfo = { exportIndex: 30, levelActorSlot: null, tickFlags: null, record: null, unresolvedReason: "lighting-fog-info-unresolved:30:FogRange3" };
    const listed: DecodedFogInfo = { exportIndex: 31, levelActorSlot: 2, tickFlags: null, record: null, unresolvedReason: "lighting-fog-info-unresolved:31:FogRange3" };
    expect(fogInfoListOf([tileOf("20_21", [unlisted, listed])]).unresolvedFogInfoReasons).toEqual(["lighting-fog-info-unresolved:31:FogRange3"]);
  });

  it("leaves out a controller level actor with bStatic, bDeleteMe or no L2NeedTick, as the root Actors walk does", () => {
    const fogInfoList = fogInfoListOf([tileOf("20_21", [fogInfoAt(40, 1), fogInfoAt(41, 2, { bStatic: true }), fogInfoAt(42, 3, { bDeleteMe: true }),
      fogInfoAt(43, 4, { L2NeedTick: false })])]);
    expect(exportIndicesOf(fogInfoList.listOrder)).toEqual([40]);
  });

  it("keeps a resident level actor without L2NeedTick, since the neighbour walk tests only bStatic and bDeleteMe", () => {
    const fogInfoList = fogInfoListOf([tileOf("20_21", []), tileOf("20_20", [fogInfoAt(50, 1, { L2NeedTick: false }), fogInfoAt(51, 2, { bStatic: true }),
      fogInfoAt(52, 3, { bDeleteMe: true })], "resident-tile")]);
    expect(exportIndicesOf(fogInfoList.listOrder)).toEqual([50]);
  });

  it("orders and filters by the controller level tile, not by the registration role, and flags the resident order once two tiles tick an actor", () => {
    const tiles = [tileOf("20_20", [fogInfoAt(60, 1), fogInfoAt(61, 2, { L2NeedTick: false })]),
      tileOf("20_21", [fogInfoAt(70, 1), fogInfoAt(71, 2, { L2NeedTick: false })], "resident-tile")];
    const scene = buildViewFogScene(tiles);
    expect(exportIndicesOf(scene.fogInfoListFor("20_21").listOrder)).toEqual([70, 60, 61]);
    expect(exportIndicesOf(scene.fogInfoListFor("20_20").listOrder)).toEqual([60, 70, 71]);
    expect(scene.fogInfoListFor("20_21")).toBe(scene.fogInfoListFor("20_21"));
    expect(scene.fogInfoListFor("20_21").residentLevelOrderUnproven).toBe(true);
    expect(fogInfoListOf([tiles[0]!, tileOf("20_21", [], "resident-tile")]).residentLevelOrderUnproven).toBe(false);
  });

  it("names an unresolved tick flag and refuses one that is not a boolean", () => {
    const unresolvedFlag = { ...fogInfo9236Record(), fields: fogInfo9236Record().fields.map(field => field.field === "L2NeedTick" ? { ...field, provenance: "unresolved", value: null } : field) };
    expect(decodeFogInfos([unresolvedFlag])[0]!.unresolvedReason).toBe("lighting-fog-info-unresolved:9236:L2NeedTick");
    expect(() => decodeFogInfos([fogInfoRecordWith(9236, 1, { bStatic: 1 })])).toThrow("lighting records: fogInfos[0].bStatic is not a boolean.");
  });

  it("registers the 88 converted 20_21 actors in the DB-25 Q6 tick order, which differs from export order at every position", () => {
    expect(db25.source.manifestSha256).toBe("173203f1b0a34bfebda3ea1fa98cc2d5e19674400944492260575e5d0b042216");
    expect(db25.source.files["fog-manager.json"]).toBe("a8268b096a6d000767b66f2f7eb860f015128f9f26c8c047896a11406c0d17c0");
    const records = decodedFogWorkedCaseRecords(fogWorkedCaseTileRecords("20_21"));
    const tickOrder = db25.levelActorSlots["20_21"]!.map(entry => entry.exportIndex);
    const listed = exportIndicesOf(fogInfoListOf([tileOf("20_21", records.fogInfos)]).listOrder);
    expect(listed).toHaveLength(88);
    expect(listed).toEqual(tickOrder);
    const exportOrder = records.fogInfos.map(fogInfo => fogInfo.exportIndex);
    expect(exportOrder.filter((exportIndex, position) => exportIndex === listed[position])).toEqual([]);
    expect(listed.indexOf(0x2a0a)).toBeLessThan(listed.indexOf(0x29f6));
    expect(records.fogInfos.map(fogInfo => fogInfo.levelActorSlot).sort((first, second) => first! - second!))
      .toEqual(db25.levelActorSlots["20_21"]!.map(entry => entry.slot));
  });
});
