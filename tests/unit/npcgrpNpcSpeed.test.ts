import { describe, expect, it, vi } from "vitest";
import type { ServedNativeTableRead } from "../../src/assets/native/fetchServedNativeTable";
import { createNpcgrpNpcSpeedOfNpc, npcgrpTableId } from "../../src/assets/native/npcgrpNpcSpeed";
import { gremlinNpcId, npcSpeedRw4, traderNpcId } from "../fixtures/npcLocomotionRw4Fixture";

const manifestSha256 = "044b09f6da3559b453cb692f34d63cc62a70dc698210c5084204f4a59d45a228";
const manifest = `/l2/tables/${manifestSha256}/npcgrp.json`;
const servedTraderRow = { npc_id: traderNpcId, class_name: "LineageNPC.a_traderA_MHuman", npc_speed: 1.2000000476837158 };
const servedGremlinRow = { npc_id: gremlinNpcId, class_name: "LineageMonster.gremlin", npc_speed: 1.0 };
const syntheticZeroSpeedRow = { npc_id: 90001, class_name: "LineageMonster.synthetic_still", npc_speed: 0 };

function servedNpcgrp(rows: readonly unknown[]): ServedNativeTableRead {
  return { status: "converted", key: `table:${npcgrpTableId}`,
    bytes: new TextEncoder().encode(JSON.stringify({ kind: "native-table", recordCount: rows.length, records: { data: rows.length, npc: rows } })),
    record: { table: npcgrpTableId, manifest, manifestSha256, manifestBytes: 1, recordCount: rows.length, sourceSha256: "8".repeat(64) } };
}

function npcSpeedOver(rows: readonly unknown[]) {
  const readTable = vi.fn(() => Promise.resolve(servedNpcgrp(rows)));
  return { readTable, npcSpeedOfNpc: createNpcgrpNpcSpeedOfNpc(readTable, new AbortController().signal) };
}

describe("npcgrp npc_speed keyed by NpcClassID, the NpcInfo id minus 1,000,000 (RW-4 q4 d05dedde)", () => {
  it("reads the served float32 npc_speed of 30001 and 20001 as the live 1.2 and 1, loading the table once", async () => {
    const { readTable, npcSpeedOfNpc } = npcSpeedOver([servedGremlinRow, servedTraderRow]);
    expect(await npcSpeedOfNpc(traderNpcId)).toEqual({ status: "factor", npcSpeed: npcSpeedRw4[traderNpcId] });
    expect(await npcSpeedOfNpc(gremlinNpcId)).toEqual({ status: "factor", npcSpeed: npcSpeedRw4[gremlinNpcId] });
    expect(readTable).toHaveBeenCalledOnce();
    expect(readTable).toHaveBeenCalledWith(npcgrpTableId, expect.any(AbortSignal));
  });

  it("gives no factor for npc_speed 0 and for an NPC without a row", async () => {
    const { npcSpeedOfNpc } = npcSpeedOver([servedGremlinRow, syntheticZeroSpeedRow]);
    expect(await npcSpeedOfNpc(syntheticZeroSpeedRow.npc_id)).toEqual({ status: "no-factor", cause: "npc-speed-zero" });
    expect(await npcSpeedOfNpc(traderNpcId)).toEqual({ status: "no-factor", cause: "npcgrp-row-absent" });
  });

  it("names a table the served catalog does not list as unserved", async () => {
    const npcSpeedOfNpc = createNpcgrpNpcSpeedOfNpc(() => Promise.resolve<ServedNativeTableRead>({ status: "not-in-catalog", key: "table:npcgrp",
      reason: "npcgrp has no tables record in the served catalog" }), new AbortController().signal);
    expect(await npcSpeedOfNpc(traderNpcId)).toEqual({ status: "unserved", reason: "npcgrp-not-in-catalog" });
  });

  it.each([
    ["a row without npc_id", [{ npc_speed: 1 }], "row 0 has no npc_id"],
    ["a row without a finite npc_speed", [{ npc_id: 1, npc_speed: "fast" }], "row 0 has no finite npc_speed"],
    ["a repeated npc", [servedGremlinRow, servedGremlinRow], `row 1 repeats npc ${gremlinNpcId}`],
  ])("refuses an npcgrp table with %s", async (_label, rows, problem) => {
    await expect(npcSpeedOver(rows).npcSpeedOfNpc(1)).rejects.toThrow(problem);
  });
});
