import { describe, expect, it } from "vitest";
import { memoizedAnimationFamilyClipsOrFailure } from "../../src/assets/native/nativeAnimationFamilyClips";
import { createPawnLocomotionAnimation } from "../../src/animation/pawnLocomotionAnimation";
import { charInfoRunByteUntracedGap, npcAnimationFamiliesUnservedNamedGap } from "../../src/animation/pawnLocomotionNamedGaps";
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
  { entityId: "character-0-1", pawn: "character", weaponType: { status: "resolved", weaponType: 1 }, locomotion: swordsmanInspection,
    namedGaps: [...swordsmanLocomotion.inspection().namedGaps, charInfoRunByteUntracedGap] },
  { entityId: "character-0-2", pawn: "character", weaponType: null, locomotion: null, namedGaps: [charInfoRunByteUntracedGap] },
  { entityId: "npc-20101-3", pawn: "npc", weaponType: { status: "resolved", weaponType: 1 }, locomotion: swordsmanInspection,
    namedGaps: [npcAnimationFamiliesUnservedNamedGap] },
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
    expect(variables.map(variable => variable.name)).toEqual(["character-0-1.weaponType", "character-0-1.waitType", "character-0-1.waitClip",
      "character-0-1.runClip", "character-0-1.namedGaps", "character-0-2.weaponType", "character-0-2.waitType", "character-0-2.waitClip",
      "character-0-2.runClip", "character-0-2.namedGaps", "npc-20101-3.weaponType", "npc-20101-3.waitType", "npc-20101-3.waitClip", "npc-20101-3.runClip",
      "npc-20101-3.namedGaps"]);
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
