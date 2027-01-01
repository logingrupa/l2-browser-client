import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ChargrpWalkAnimFrameOfRow } from "../../src/assets/native/chargrpWalkAnimFrames";
import { followPawnRunStarts } from "../../src/runtime/pawnRunStarts";
import { wireSpawnedPawnLocomotion, type SpawnedPawnLocomotion } from "../../src/runtime/spawnedPawnLocomotion";
import { walkSequenceOfPawn, type WalkSequenceSourcesOfPawns } from "../../src/runtime/walkSequenceOfPawn";
import type { PawnWalkSequenceLookup } from "../../src/scene/world/movement/core/pawnRunStart";
import type { WorldEntity, WorldEvent } from "../../src/world/worldTypes";
import { pawnRules } from "../fixtures/movement/pawnWorldFixtures";
import { fakeSpawnedPawnAdapter, npcSpeedOfNoNpc } from "./support/spawnedPawnLocomotionHarness";

const localPlayerId = "local-player";
const spawnedCharacterId = "character-0-1";
const localPlayerWithoutOneHandWalk: PawnWalkSequenceLookup = { kind: "not-found", key: "WalkAnimName[1]", familyStatus: "unreferenced" };
const servedChargrpRowZeroWalkAnimFrame: ChargrpWalkAnimFrameOfRow = chargrpIndex => chargrpIndex === 0 ? { status: "served", walkAnimFrame: 12 }
  : { status: "unserved", reason: `chargrp-row-${chargrpIndex}-not-served` };
const pawn = (id: string, kind: WorldEntity["kind"]): WorldEntity => ({ id, kind, displayName: id, position: { x: 0, y: 0, z: 0 }, orientationRadians: 0,
  health: 100, maximumHealth: 100, animation: "idle", characterTemplateIndex: 0 });
const spawn = (entity: WorldEntity): Extract<WorldEvent, { type: "spawn" }> => ({ type: "spawn", entity, collision: null });

describe("WalkAnimName[w] lookup routed to the local player's own locomotion or to the spawned pawns", () => {
  let spawnedPawnLocomotion: SpawnedPawnLocomotion;
  beforeEach(() => {
    spawnedPawnLocomotion = wireSpawnedPawnLocomotion({ adapter: fakeSpawnedPawnAdapter(), initialSpawns: [],
      handnessOfItem: () => Promise.resolve({ status: "unlisted" }), npcSpeedOfNpc: npcSpeedOfNoNpc, runStartOf: () => ({ kind: "npc-runs-from-first-tick" }), appRand: () => 0 });
  });
  afterEach(() => spawnedPawnLocomotion.dispose());

  it("RW13-5 asks the local player's locomotion for the local player, which the spawned pawns cannot answer, and the spawned pawns for every other id", () => {
    const sources: WalkSequenceSourcesOfPawns = { localPlayerId, localPlayerLocomotion: { walkSequence: () => localPlayerWithoutOneHandWalk },
      spawnedPawnLocomotion };
    expect(spawnedPawnLocomotion.walkSequenceOf(localPlayerId)).toEqual({ kind: "unresolved", reason: "local-player-has-no-spawned-pawn" });
    expect(walkSequenceOfPawn(sources, localPlayerId)).toBe(localPlayerWithoutOneHandWalk);
    expect(walkSequenceOfPawn(sources, spawnedCharacterId)).toEqual({ kind: "unresolved", reason: "character-0-1-has-no-spawned-pawn" });
    const runStarts = followPawnRunStarts({ adapter: fakeSpawnedPawnAdapter(), initialSpawns: [spawn(pawn(localPlayerId, "local-player")),
      spawn(pawn(spawnedCharacterId, "remote-player"))], walkAnimFrameOfRow: servedChargrpRowZeroWalkAnimFrame, rules: pawnRules,
      walkSequenceOf: entityId => walkSequenceOfPawn(sources, entityId) });
    expect(runStarts.runStartOf(localPlayerId)).toEqual({ kind: "runs-without-walk-sequence", key: "WalkAnimName[1]", familyStatus: "unreferenced" });
    expect(runStarts.runStartOf(spawnedCharacterId)).toEqual({ kind: "walks-until-limit", walkAnimFrameInMove: 12, limitSeconds: 0.4 });
    runStarts.release();
  });
});
