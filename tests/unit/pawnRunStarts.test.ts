import { describe, expect, it } from "vitest";
import type { ChargrpWalkAnimFrameOfRow } from "../../src/assets/native/chargrpWalkAnimFrames";
import { describePawnRunStart, type PawnWalkSequenceLookup } from "../../src/scene/world/movement/core/pawnRunStart";
import { followPawnRunStarts } from "../../src/runtime/pawnRunStarts";
import type { WorldEntity, WorldEvent } from "../../src/world/worldTypes";
import { pawnRules } from "../fixtures/movement/pawnWorldFixtures";

const servedWalkAnimFrameByRow = new Map([[0, 12], [14, 0]]);
const servedRows: ChargrpWalkAnimFrameOfRow = chargrpIndex => {
  const walkAnimFrame = servedWalkAnimFrameByRow.get(chargrpIndex);
  return walkAnimFrame === undefined ? { status: "unserved", reason: `chargrp-row-${chargrpIndex}-not-served` } : { status: "served", walkAnimFrame };
};
const entity = (id: string, kind: WorldEntity["kind"], characterTemplateIndex?: number): WorldEntity => ({ id, kind, displayName: id,
  position: { x: 0, y: 0, z: 0 }, orientationRadians: 0, health: 100, maximumHealth: 100, animation: "idle",
  ...(characterTemplateIndex === undefined ? {} : { characterTemplateIndex }) });
const spawn = (spawned: WorldEntity): Extract<WorldEvent, { type: "spawn" }> => ({ type: "spawn", entity: spawned, collision: null });
const foundWalkSequence: PawnWalkSequenceLookup = { kind: "found" };
const unreferencedOneHandWalkSequence: PawnWalkSequenceLookup = { kind: "not-found", key: "WalkAnimName[1]", familyStatus: "unreferenced" };
const everyWalkSequenceFound = () => foundWalkSequence;

function fakeAdapter() {
  const listeners = new Set<(event: WorldEvent) => void>();
  return {
    subscribe(listener: (event: WorldEvent) => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    emit(event: WorldEvent) { for (const listener of [...listeners]) listener(event); },
    get listenerCount() { return listeners.size; },
  };
}

describe("pawn run start written at spawn from the pawn's own chargrp row", () => {
  it("gives the local player and each spawned character the WalkAnimFrameInMove / 30 limit of its own row and an NPC the run from the first tick", () => {
    const adapter = fakeAdapter();
    const runStarts = followPawnRunStarts({ adapter, initialSpawns: [spawn(entity("local-player", "local-player", 0))], walkAnimFrameOfRow: servedRows,
      rules: pawnRules, walkSequenceOf: everyWalkSequenceFound });
    adapter.emit(spawn(entity("character-14-1", "remote-player", 14)));
    adapter.emit(spawn(entity("npc-20101-1", "monster")));
    expect(runStarts.runStartOf("local-player")).toEqual({ kind: "walks-until-limit", walkAnimFrameInMove: 12, limitSeconds: 0.4 });
    expect(describePawnRunStart(runStarts.runStartOf("local-player"))).toBe("walk speed for the first 0.4 s");
    expect(runStarts.runStartOf("character-14-1")).toEqual({ kind: "walks-until-limit", walkAnimFrameInMove: 0, limitSeconds: 0 });
    expect(runStarts.runStartOf("npc-20101-1")).toEqual({ kind: "npc-runs-from-first-tick" });
    runStarts.release();
    expect(adapter.listenerCount).toBe(0);
  });

  it("names chargrp-walk-anim-frame-unserved for an unserved row, a pawn without a chargrp index and a pawn with no spawn record", () => {
    const adapter = fakeAdapter();
    const runStarts = followPawnRunStarts({ adapter, initialSpawns: [], walkAnimFrameOfRow: servedRows, rules: pawnRules,
      walkSequenceOf: everyWalkSequenceFound });
    adapter.emit(spawn(entity("character-15-1", "remote-player", 15)));
    adapter.emit(spawn(entity("local-player", "local-player")));
    const gapOf = (entityId: string) => {
      const runStart = runStarts.runStartOf(entityId);
      return runStart.kind === "unserved" ? `${runStart.gap.name} ${runStart.gap.detail.split(":")[0]}` : runStart.kind;
    };
    expect(gapOf("character-15-1")).toBe("chargrp-walk-anim-frame-unserved chargrp-row-15-not-served");
    expect(gapOf("local-player")).toBe("chargrp-walk-anim-frame-unserved local-player-has-no-chargrp-index");
    adapter.emit({ type: "despawn", entityId: "character-15-1" });
    expect(gapOf("character-15-1")).toBe("chargrp-walk-anim-frame-unserved character-15-1-has-no-spawn-record");
    expect(describePawnRunStart(runStarts.runStartOf("local-player"))).toBe("run start chargrp-walk-anim-frame-unserved");
    runStarts.release();
  });

  it("RW13-5 runs a player whose WalkAnimName[w] FindSeq finds nothing from the first tick, over a served limit or an unserved row, and never looks it up for an NPC", () => {
    const adapter = fakeAdapter();
    const lookedUpEntityIds: string[] = [];
    const runStarts = followPawnRunStarts({ adapter, initialSpawns: [spawn(entity("local-player", "local-player", 0))], walkAnimFrameOfRow: servedRows,
      rules: pawnRules, walkSequenceOf: entityId => { lookedUpEntityIds.push(entityId); return unreferencedOneHandWalkSequence; } });
    adapter.emit(spawn(entity("character-15-1", "remote-player", 15)));
    adapter.emit(spawn(entity("npc-20101-1", "monster")));
    expect(lookedUpEntityIds).toEqual([]);
    const runsWithoutWalkSequence = { kind: "runs-without-walk-sequence", key: "WalkAnimName[1]", familyStatus: "unreferenced" };
    expect(runStarts.runStartOf("local-player")).toEqual(runsWithoutWalkSequence);
    expect(describePawnRunStart(runStarts.runStartOf("local-player"))).toBe("runs from the first tick: WalkAnimName[1] not found (unreferenced)");
    expect(runStarts.runStartOf("character-15-1")).toEqual(runsWithoutWalkSequence);
    expect(runStarts.runStartOf("npc-20101-1")).toEqual({ kind: "npc-runs-from-first-tick" });
    expect(lookedUpEntityIds).toEqual(["local-player", "local-player", "character-15-1"]);
    runStarts.release();
  });

  it("RW13-5 reads the walk sequence on every call, so a weapon change mid-move switches the gate, and an unresolved lookup keeps the spawn run start", () => {
    const adapter = fakeAdapter();
    let currentWalkSequence: PawnWalkSequenceLookup = foundWalkSequence;
    const runStarts = followPawnRunStarts({ adapter, initialSpawns: [spawn(entity("local-player", "local-player", 0))], walkAnimFrameOfRow: servedRows,
      rules: pawnRules, walkSequenceOf: () => currentWalkSequence });
    expect(runStarts.runStartOf("local-player")).toEqual({ kind: "walks-until-limit", walkAnimFrameInMove: 12, limitSeconds: 0.4 });
    currentWalkSequence = { kind: "not-found", key: "WalkAnimName[6]", familyStatus: "missing" };
    expect(runStarts.runStartOf("local-player")).toEqual({ kind: "runs-without-walk-sequence", key: "WalkAnimName[6]", familyStatus: "missing" });
    currentWalkSequence = { kind: "unresolved", reason: "walk-anim-weapon-type-unknown:9" };
    expect(runStarts.runStartOf("local-player")).toEqual({ kind: "walks-until-limit", walkAnimFrameInMove: 12, limitSeconds: 0.4 });
    runStarts.release();
  });
});
