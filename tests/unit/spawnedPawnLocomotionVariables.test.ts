import { describe, expect, it } from "vitest";
import { memoizedAnimationFamilyClipsOrFailure } from "../../src/assets/native/nativeAnimationFamilyClips";
import { createPawnLocomotionAnimation } from "../../src/animation/pawnLocomotionAnimation";
import { characterSpawnMoveTypeUnservedGap, npcAnimationFamiliesUnservedNamedGap } from "../../src/animation/pawnLocomotionNamedGaps";
import { npcRunsFromFirstTick } from "../../src/scene/world/movement/core/pawnRunStart";
import { createSandboxSpawnedNpcs } from "../../src/runtime/sandboxSpawnedNpcs";
import type { SpawnedPawnLocomotionInspection } from "../../src/runtime/spawnedPawnLocomotion";
import {
  readSpawnedPawnWaitPose, spawnedPawnLocomotionSummary, spawnedPawnLocomotionVariables, spawnedPawnVariables,
} from "../../src/runtime/spawnedPawnLocomotionVariables";
import { npcSpeedRw4, traderNpcId } from "../fixtures/npcLocomotionRw4Fixture";
import { animationFamiliesDocument, packageWithAnimationFamilies, servedMFighterRunAndWaitReferences } from "./support/nativeAnimationFamiliesFixture";
import { everyRateRowAbsentAnimationRates } from "./support/syntheticNpcAnimationFamilies";

const swordsmanLocomotion = createPawnLocomotionAnimation({ animationRates: undefined, families: memoizedAnimationFamilyClipsOrFailure(packageWithAnimationFamilies(animationFamiliesDocument(servedMFighterRunAndWaitReferences))),
  weaponType: () => ({ status: "resolved", weaponType: 1 }), runStart: () => npcRunsFromFirstTick });
swordsmanLocomotion.tickStationary({ deltaSeconds: .1, yawRadians: 0, channel: { clip: null, rate: 1, elapsedSeconds: 0, completed: false, isLoadedClip: () => true } });
const swordsmanInspection = swordsmanLocomotion.inspection();
const inspections: readonly SpawnedPawnLocomotionInspection[] = [
  { entityId: "character-0-1", pawn: "character", weaponType: { status: "resolved", weaponType: 1 }, gait: "run", gaitSource: "spawn-move-type",
    npcSpeed: { status: "player-pawn" }, locomotion: swordsmanInspection, meleeAttack: null, namedGaps: swordsmanLocomotion.inspection().namedGaps },
  { entityId: "character-0-2", pawn: "character", weaponType: null, gait: null, gaitSource: null, npcSpeed: { status: "player-pawn" }, locomotion: null,
    meleeAttack: null, namedGaps: [characterSpawnMoveTypeUnservedGap] },
  { entityId: "npc-20101-3", pawn: "npc", weaponType: { status: "resolved", weaponType: 1 }, gait: "walk", gaitSource: "change-move-type",
    npcSpeed: { status: "factor", npcSpeed: Math.fround(1.2) },
    locomotion: swordsmanInspection, meleeAttack: null, namedGaps: [npcAnimationFamiliesUnservedNamedGap] },
];
const source = { inspection: () => inspections };

describe("spawned pawn locomotion on the developer sheet", () => {
  it("summarises each spawned character's and NPC's CurWeaponType, wait and run clips", () => {
    expect(spawnedPawnLocomotionSummary(source)).toBe("character-0-1: CurWeaponType 1; wait Wait_1HS_MFighter (WaitAnimName[1]); run no selection yet"
      + " | character-0-2: unread; wait model loading; run model loading | npc-20101-3: CurWeaponType 1; wait Wait_1HS_MFighter (WaitAnimName[1]); run no selection yet");
    expect(spawnedPawnLocomotionSummary({ inspection: () => [] })).toBe("no spawned pawns");
  });

  it("lists weapon type, gait and its source, rates and their factors, wait type, dead, each family clip and gap variables per character and per NPC", () => {
    const variables = spawnedPawnLocomotionVariables(source);
    const valueOf = (name: string) => variables.find(variable => variable.name === name)?.value();
    const pawnRows = (entityId: string, npcRows: readonly string[]) => [`${entityId}.weaponType`, `${entityId}.gait`, ...npcRows, `${entityId}.clipRates`,
      `${entityId}.clipRateFactors`, `${entityId}.waitType`, `${entityId}.dead`, `${entityId}.waitClip`, `${entityId}.walkClip`, `${entityId}.runClip`,
      `${entityId}.turnClip`, `${entityId}.attack`, `${entityId}.namedGaps`];
    expect(variables.map(variable => variable.name)).toEqual([...pawnRows("character-0-1", []), ...pawnRows("character-0-2", []),
      ...pawnRows("npc-20101-3", ["npc-20101-3.npcSpeed"])]);
    expect([valueOf("character-0-1.gait"), valueOf("character-0-2.gait"), valueOf("npc-20101-3.gait")])
      .toEqual(["run (spawn MoveType)", "unserved", "walk (OnChangeMoveType)"]);
    expect(valueOf("npc-20101-3.npcSpeed")).toBe(`served ${Math.fround(1.2)}`);
    expect(valueOf("npc-20101-3.clipRates")).toMatch(/^run source rate \(unserved: pawn-run-anim-rate-unserved, move-multiplier-unserved\); walk /);
    expect(valueOf("character-0-2.clipRates")).toBe("model loading");
    expect(valueOf("npc-20101-3.clipRateFactors")).toBe("run RunAnimRate[w] +0x1180 missing (pawn-run-anim-rate-unserved) × moveMultiplier +0x6b4 "
      + "missing (move-multiplier-unserved); walk WalkAnimRate[w] +0x1160 missing (pawn-walk-anim-rate-unserved) × moveMultiplier +0x6b4 missing "
      + "(move-multiplier-unserved); wait moveMultiplier +0x6b4 missing (move-multiplier-unserved); turn moveMultiplier +0x6b4 missing "
      + "(move-multiplier-unserved)");
    expect([valueOf("npc-20101-3.dead"), valueOf("character-0-2.dead")]).toEqual(["false", "model loading"]);
    expect([valueOf("npc-20101-3.walkClip"), valueOf("npc-20101-3.turnClip"), valueOf("npc-20101-3.attack")])
      .toEqual(["no selection yet", "no selection yet", "model loading"]);
    expect(valueOf("character-0-1.waitType")).toBe("1 (standing)");
    expect(valueOf("character-0-1.waitClip")).toBe("transition no selection yet; PlayWaiting no selection yet; wait Wait_1HS_MFighter (WaitAnimName[1])");
    expect([valueOf("character-0-2.waitType"), valueOf("character-0-2.waitClip")]).toEqual(["model loading", "model loading"]);
    expect(valueOf("npc-20101-3.namedGaps")).toBe("npc-animation-families-unserved");
    expect(variables.find(variable => variable.name === "npc-20101-3.weaponType")?.source).toContain("NpcInfo body parts 7 and 8");
  });

  it("shows each served rate factor of a trader with npc_speed and a served moveMultiplier, and only the moveMultiplier for its wait", () => {
    const traderNpcSpeed = npcSpeedRw4[traderNpcId]!;
    const traderLocomotion = createPawnLocomotionAnimation({ animationRates: everyRateRowAbsentAnimationRates,
      families: memoizedAnimationFamilyClipsOrFailure(packageWithAnimationFamilies(animationFamiliesDocument(servedMFighterRunAndWaitReferences))),
      weaponType: () => ({ status: "resolved", weaponType: 0 }), runStart: () => npcRunsFromFirstTick,
      npcPawn: { npcSpeed: () => ({ status: "factor", npcSpeed: traderNpcSpeed }) } });
    traderLocomotion.setServedMoveMultiplier(1);
    const trader: SpawnedPawnLocomotionInspection = { entityId: "npc-30001-1", pawn: "npc", weaponType: { status: "resolved", weaponType: 0 }, gait: "run",
      gaitSource: "spawn-move-type", npcSpeed: { status: "factor", npcSpeed: traderNpcSpeed }, locomotion: traderLocomotion.inspection(), meleeAttack: null, namedGaps: [] };
    const valueOf = (name: string) => spawnedPawnVariables({ inspection: () => [trader] }, trader.entityId, "npc").find(variable => variable.name === name)?.value();
    expect(valueOf("npc-30001-1.clipRateFactors")).toBe(`run RunAnimRate[w] +0x1180 1 × npc_speed +0x58 ${traderNpcSpeed} × moveMultiplier +0x6b4 1; `
      + `walk WalkAnimRate[w] +0x1160 1 × npc_speed +0x58 ${traderNpcSpeed} × moveMultiplier +0x6b4 1; wait moveMultiplier +0x6b4 1; turn moveMultiplier +0x6b4 1`);
    expect(valueOf("npc-30001-1.clipRates")).toMatch(new RegExp(`^run ${traderNpcSpeed}; walk ${traderNpcSpeed}; wait 1; `));
    expect(valueOf("npc-30001-1.npcSpeed")).toBe(`served ${traderNpcSpeed}`);
    const withoutNpcId: SpawnedPawnLocomotionInspection = { ...trader, entityId: "npc-unknown-2", npcSpeed: { status: "npc-id-absent" } };
    expect(spawnedPawnVariables({ inspection: () => [withoutNpcId] }, withoutNpcId.entityId, "npc").find(variable => variable.name === "npc-unknown-2.npcSpeed")
      ?.value()).toBe("no npcId spawned");
    expect(spawnedPawnVariables({ inspection: () => [] }, trader.entityId, "npc").every(variable => variable.value() === "despawned")).toBe(true);
  });

  it("offers only the spawned NPCs to the NPC locomotion picker, with their own rows", () => {
    const spawnedNpcs = createSandboxSpawnedNpcs(source);
    expect(spawnedNpcs.entityIds()).toEqual(["npc-20101-3"]);
    expect(spawnedNpcs.variables("npc-20101-3").map(variable => variable.name)).toContain("npc-20101-3.npcSpeed");
  });

  it("reads a spawned character's and NPC's wait pose, and names a loading model and a despawned entity", () => {
    expect(readSpawnedPawnWaitPose(source, "character-0-1")).toBe(swordsmanInspection);
    expect(readSpawnedPawnWaitPose(source, "character-0-2")).toBe("model loading");
    expect(readSpawnedPawnWaitPose(source, "npc-20101-3")).toBe(swordsmanInspection);
    expect(readSpawnedPawnWaitPose(source, "character-0-9")).toBe("despawned");
  });
});
