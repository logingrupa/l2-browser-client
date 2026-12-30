import { describe, expect, it } from "vitest";
import { memoizedAnimationFamilyClipsOrFailure } from "../../src/assets/native/nativeAnimationFamilyClips";
import { createPawnLocomotionAnimation } from "../../src/animation/pawnLocomotionAnimation";
import { characterSpawnMoveTypeUnservedGap, npcAnimationFamiliesUnservedNamedGap } from "../../src/animation/pawnLocomotionNamedGaps";
import { npcRunsFromFirstTick } from "../../src/scene/world/movement/core/pawnRunStart";
import type { SpawnedPawnLocomotionInspection } from "../../src/runtime/spawnedPawnLocomotion";
import {
  readSpawnedPawnWaitPose, spawnedPawnLocomotionSummary, spawnedPawnLocomotionVariables,
} from "../../src/runtime/spawnedPawnLocomotionVariables";
import { animationFamiliesDocument, packageWithAnimationFamilies, servedMFighterRunAndWaitReferences } from "./support/nativeAnimationFamiliesFixture";

const swordsmanLocomotion = createPawnLocomotionAnimation({ animationRates: undefined, families: memoizedAnimationFamilyClipsOrFailure(packageWithAnimationFamilies(animationFamiliesDocument(servedMFighterRunAndWaitReferences))),
  weaponType: () => ({ status: "resolved", weaponType: 1 }), runStart: () => npcRunsFromFirstTick });
swordsmanLocomotion.tickStationary({ deltaSeconds: .1, yawRadians: 0, channel: { clip: null, rate: 1, elapsedSeconds: 0, completed: false, isLoadedClip: () => true } });
const swordsmanInspection = swordsmanLocomotion.inspection();
const inspections: readonly SpawnedPawnLocomotionInspection[] = [
  { entityId: "character-0-1", pawn: "character", weaponType: { status: "resolved", weaponType: 1 }, gait: "run", npcSpeed: { status: "player-pawn" },
    locomotion: swordsmanInspection, namedGaps: swordsmanLocomotion.inspection().namedGaps },
  { entityId: "character-0-2", pawn: "character", weaponType: null, gait: null, npcSpeed: { status: "player-pawn" }, locomotion: null,
    namedGaps: [characterSpawnMoveTypeUnservedGap] },
  { entityId: "npc-20101-3", pawn: "npc", weaponType: { status: "resolved", weaponType: 1 }, gait: "walk", npcSpeed: { status: "factor", npcSpeed: Math.fround(1.2) },
    locomotion: swordsmanInspection, namedGaps: [npcAnimationFamiliesUnservedNamedGap] },
];
const source = { inspection: () => inspections };

describe("spawned pawn locomotion on the developer sheet", () => {
  it("summarises each spawned character's and NPC's CurWeaponType, wait and run clips", () => {
    expect(spawnedPawnLocomotionSummary(source)).toBe("character-0-1: CurWeaponType 1; wait Wait_1HS_MFighter (WaitAnimName[1]); run no selection yet"
      + " | character-0-2: unread; wait model loading; run model loading | npc-20101-3: CurWeaponType 1; wait Wait_1HS_MFighter (WaitAnimName[1]); run no selection yet");
    expect(spawnedPawnLocomotionSummary({ inspection: () => [] })).toBe("no spawned pawns");
  });

  it("lists weapon type, wait type, wait, run and gap variables per character and per NPC", () => {
    const variables = spawnedPawnLocomotionVariables(source);
    const valueOf = (name: string) => variables.find(variable => variable.name === name)?.value();
    const pawnRows = (entityId: string, npcRows: readonly string[]) => [`${entityId}.weaponType`, `${entityId}.gait`, ...npcRows, `${entityId}.clipRates`,
      `${entityId}.waitType`, `${entityId}.waitClip`, `${entityId}.runClip`, `${entityId}.namedGaps`];
    expect(variables.map(variable => variable.name)).toEqual([...pawnRows("character-0-1", []), ...pawnRows("character-0-2", []),
      ...pawnRows("npc-20101-3", ["npc-20101-3.npcSpeed"])]);
    expect([valueOf("character-0-1.gait"), valueOf("character-0-2.gait"), valueOf("npc-20101-3.gait")]).toEqual(["run", "unserved", "walk"]);
    expect(valueOf("npc-20101-3.npcSpeed")).toBe(`served ${Math.fround(1.2)}`);
    expect(valueOf("npc-20101-3.clipRates")).toMatch(/^run source rate \(unserved: pawn-run-anim-rate-unserved, move-multiplier-unserved\); walk /);
    expect(valueOf("character-0-2.clipRates")).toBe("model loading");
    expect(valueOf("character-0-1.waitType")).toBe("1 (standing)");
    expect(valueOf("character-0-1.waitClip")).toBe("transition no selection yet; PlayWaiting no selection yet; wait Wait_1HS_MFighter (WaitAnimName[1])");
    expect([valueOf("character-0-2.waitType"), valueOf("character-0-2.waitClip")]).toEqual(["model loading", "model loading"]);
    expect(valueOf("npc-20101-3.namedGaps")).toBe("npc-animation-families-unserved");
    expect(variables.find(variable => variable.name === "npc-20101-3.weaponType")?.source).toContain("NpcInfo body parts 7 and 8");
  });

  it("reads a spawned character's and NPC's wait pose, and names a loading model and a despawned entity", () => {
    expect(readSpawnedPawnWaitPose(source, "character-0-1")).toBe(swordsmanInspection);
    expect(readSpawnedPawnWaitPose(source, "character-0-2")).toBe("model loading");
    expect(readSpawnedPawnWaitPose(source, "npc-20101-3")).toBe(swordsmanInspection);
    expect(readSpawnedPawnWaitPose(source, "character-0-9")).toBe("despawned");
  });
});
