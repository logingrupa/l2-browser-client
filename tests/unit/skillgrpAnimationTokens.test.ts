import { describe, expect, it, vi } from "vitest";
import { createSkillgrpAnimationTokenOfSkill } from "../../src/assets/native/skillgrpAnimationTokens";
import { servedIceBoltRow, servedPowerStrikeRow, servedSkillgrpTable, skillgrpDocument } from "./support/servedSkillgrpFixture";

function tokenOver(rows: readonly unknown[]) {
  const readTable = vi.fn(() => Promise.resolve(servedSkillgrpTable(skillgrpDocument(rows), rows.length)));
  return { readTable, tokenOfSkill: createSkillgrpAnimationTokenOfSkill(readTable, new AbortController().signal) };
}

describe("skillgrp animation tokens", () => {
  it("reads the served animation token S for Power Strike 3:1 and f for Ice Bolt 1184:1 from one table read", async () => {
    const { readTable, tokenOfSkill } = tokenOver([servedPowerStrikeRow, servedIceBoltRow]);
    expect(await tokenOfSkill(3, 1)).toEqual({ status: "resolved", value: "S" });
    expect(await tokenOfSkill(1184, 1)).toEqual({ status: "resolved", value: "f" });
    expect(readTable).toHaveBeenCalledOnce();
  });

  it("names a skill level the served table does not list", async () => {
    expect(await tokenOver([servedPowerStrikeRow]).tokenOfSkill(3, 2)).toEqual({ status: "unresolved", reason: "skill-anim-token-unresolved:3:2" });
  });

  it("refuses a row without an animation string", async () => {
    const { animation: _animation, ...rowWithoutAnimation } = servedPowerStrikeRow;
    await expect(tokenOver([rowWithoutAnimation]).tokenOfSkill(3, 1)).rejects.toThrow("row 0 has no animation string");
  });
});
