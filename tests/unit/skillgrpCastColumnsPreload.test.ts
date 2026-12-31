import { describe, expect, it, vi } from "vitest";
import type { ServedNativeTableRead } from "../../src/assets/native/fetchServedNativeTable";
import { createSkillgrpCastColumns } from "../../src/assets/native/skillgrpCastColumns";
import { NativeSliceAdapter } from "../../src/world/NativeSliceAdapter";
import { committedMoveTypes as moveTypes, sourcedHumanFighterSpeed as speed } from "../fixtures/movement/pawnWorldFixtures";
import { servedCharacterZeroPresentation } from "../support/localPlayerPresentationFixture";
import { recordAdapterEvents } from "../support/sandboxAdapterEvents";
import { servedPowerStrikeRow, servedSkillgrpTable, skillgrpDocument } from "./support/servedSkillgrpFixture";

const origin = { x: 2, y: 3, z: 4 };
const collision = { radius: 9, height: 23 };
const settleCasts = () => new Promise<void>(resolve => setTimeout(resolve, 0));

function skillgrpReadThatNeverAnswersAgain() {
  let tableReads = 0;
  return vi.fn((): Promise<ServedNativeTableRead> => {
    tableReads += 1;
    return tableReads === 1 ? Promise.resolve(servedSkillgrpTable(skillgrpDocument([servedPowerStrikeRow]), 1)) : new Promise<never>(() => undefined);
  });
}

function movingCastingAdapter(skillHitTime: ReturnType<typeof createSkillgrpCastColumns>["hitTimeOfCast"]) {
  return new NativeSliceAdapter(origin, servedCharacterZeroPresentation, { walkSupported: true, speed, collision, moveTypes, skillHitTime });
}

describe("skillgrp cast columns loaded before the first cast", () => {
  it("delivers the first cast and the move after it in dispatch order, with the move not held behind a table load, once the columns are loaded", async () => {
    const readTable = skillgrpReadThatNeverAnswersAgain();
    const columns = createSkillgrpCastColumns(readTable, new AbortController().signal);
    await columns.loadCastColumns();
    const adapter = movingCastingAdapter(columns.hitTimeOfCast);
    const receivedEvents = recordAdapterEvents(adapter);
    adapter.dispatch({ type: "cast-skill", skillId: 3, level: 1 });
    adapter.dispatch({ type: "move-local", position: { x: 2.7, y: 900, z: 4 } });
    await settleCasts();
    expect(receivedEvents.map(event => event.type)).toEqual(["skill-cast", "move"]);
    expect(readTable).toHaveBeenCalledOnce();
    adapter.dispose();
  });

  it("holds the move behind a first cast whose table read has not answered, which is why the runtime loads the columns at start", async () => {
    const columns = createSkillgrpCastColumns(() => new Promise<never>(() => undefined), new AbortController().signal);
    const adapter = movingCastingAdapter(columns.hitTimeOfCast);
    const receivedEvents = recordAdapterEvents(adapter);
    adapter.dispatch({ type: "cast-skill", skillId: 3, level: 1 });
    adapter.dispatch({ type: "move-local", position: { x: 2.7, y: 900, z: 4 } });
    await settleCasts();
    expect(receivedEvents).toEqual([]);
    adapter.dispose();
  });

  it("reads the skillgrp table once for the load and every later column read", async () => {
    const readTable = skillgrpReadThatNeverAnswersAgain();
    const columns = createSkillgrpCastColumns(readTable, new AbortController().signal);
    await columns.loadCastColumns();
    await columns.loadCastColumns();
    expect(await columns.hitTimeOfCast(3, 1)).toEqual({ status: "resolved", milliseconds: 1080 });
    expect(readTable).toHaveBeenCalledOnce();
  });
});
