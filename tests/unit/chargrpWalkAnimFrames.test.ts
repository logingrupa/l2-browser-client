import { describe, expect, it, vi } from "vitest";
import { loadChargrpWalkAnimFrames } from "../../src/assets/native/chargrpWalkAnimFrames";
import type { ServedNativeTableRead } from "../../src/assets/native/fetchServedNativeTable";

const manifest = "/l2/tables/ff3cb5713404bee65ad02f5483df538556a7cd32f6c6e57af22b2bffe136b880/chargrp.json";
const servedPlayerBodyWalkAnimFrame = 12;
const servedChargrpRows = [...Array.from({ length: 14 }, () => ({ walkanimframe: servedPlayerBodyWalkAnimFrame })), { walkanimframe: 0 }];

function servedChargrp(rows: readonly unknown[]): ServedNativeTableRead {
  return { status: "converted", key: "table:chargrp",
    bytes: new TextEncoder().encode(JSON.stringify({ kind: "native-table", recordCount: rows.length, records: { Char: rows } })),
    record: { table: "chargrp", manifest, manifestSha256: "ff3cb5713404bee65ad02f5483df538556a7cd32f6c6e57af22b2bffe136b880", manifestBytes: 1,
      recordCount: rows.length, sourceSha256: "2bb52de25ef3558f51e458c0095efcd9c509dfd5b5695a269f268b5f235fbc0f" } };
}

const walkAnimFramesOver = (read: ServedNativeTableRead) => {
  const readTable = vi.fn(() => Promise.resolve(read));
  return { readTable, load: loadChargrpWalkAnimFrames(readTable, new AbortController().signal) };
};

describe("chargrp walkanimframe from the served chargrp table", () => {
  it("reads the walkanimframe of each served Char row by its chargrp index and leaves a row past the table unserved", async () => {
    const { readTable, load } = walkAnimFramesOver(servedChargrp(servedChargrpRows));
    const walkAnimFrameOfRow = await load;
    expect(readTable).toHaveBeenCalledWith("chargrp", expect.any(AbortSignal));
    expect(walkAnimFrameOfRow(0)).toEqual({ status: "served", walkAnimFrame: servedPlayerBodyWalkAnimFrame });
    expect(walkAnimFrameOfRow(13)).toEqual({ status: "served", walkAnimFrame: servedPlayerBodyWalkAnimFrame });
    expect(walkAnimFrameOfRow(14)).toEqual({ status: "served", walkAnimFrame: 0 });
    expect(walkAnimFrameOfRow(15)).toEqual({ status: "unserved", reason: "chargrp-row-15-not-served" });
  });

  it("names a row without the walkanimframe column and a table missing from the catalog as unserved, never a default", async () => {
    const withoutColumn = await walkAnimFramesOver(servedChargrp([{ walkanimframe: 12 }, { face_icon: "none" }])).load;
    expect(withoutColumn(1)).toEqual({ status: "unserved", reason: "chargrp-row-1-walkanimframe-absent" });
    const notInCatalog = await walkAnimFramesOver({ status: "not-in-catalog", key: "table:chargrp", reason: "chargrp has no tables record" }).load;
    expect(notInCatalog(0)).toEqual({ status: "unserved", reason: "chargrp-not-in-catalog" });
  });

  it("refuses a walkanimframe that is not an integer and a row that is not a record", async () => {
    await expect(walkAnimFramesOver(servedChargrp([{ walkanimframe: "12" }])).load).rejects.toThrow(`Native table ${manifest} is invalid: row 0 has a `
      + "walkanimframe that is not an integer.");
    await expect(walkAnimFramesOver(servedChargrp([{ walkanimframe: 12.5 }])).load).rejects.toThrow("row 0 has a walkanimframe that is not an integer");
    await expect(walkAnimFramesOver(servedChargrp([12])).load).rejects.toThrow("row 0 is not a record");
  });
});
