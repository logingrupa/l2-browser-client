import { describe, expect, it } from "vitest";
import { memoizedAnimationFamilyClipsOrFailure } from "../../src/assets/native/nativeAnimationFamilyClips";
import { npcRunsFromFirstTick } from "../../src/scene/world/movement/core/pawnRunStart";
import { createPawnLocomotionAnimation, type PawnMovementTick } from "../../src/animation/pawnLocomotionAnimation";
import type { WeaponAnimTypeRead } from "../../src/assets/native/skillAnimationSelection";
import type { AssetPackage } from "../../src/assets/package/readAssetPackage";
import { pawnLocomotionVariables } from "../../src/runtime/pawnLocomotionVariables";
import {
  animationFamiliesDocument, packageWithAnimationFamilies, servedMFighterHandCombatWaitWalkAndTurnReferences, servedMFighterHandWaitPoseReferences,
  servedMFighterRunAndWaitReferences,
} from "./support/nativeAnimationFamiliesFixture";

const servedFamiliesPackage = packageWithAnimationFamilies(animationFamiliesDocument([...servedMFighterRunAndWaitReferences,
  ...servedMFighterHandCombatWaitWalkAndTurnReferences]));
const servedWaitPosePackage = packageWithAnimationFamilies(animationFamiliesDocument([...servedMFighterRunAndWaitReferences,
  ...servedMFighterHandCombatWaitWalkAndTurnReferences, ...servedMFighterHandWaitPoseReferences]));
const servedFMagicPackageWithoutFamilies = { manifest: { id: "interlude:assembly:character-9" } as AssetPackage["manifest"], files: new Map() } as AssetPackage;
const locomotionClips = { walkClip: "Walk_Hand_MFighter", runClip: "Run_Hand_MFighter", walkSource: "footstep-pair", reason: null } as const;
const stationaryTick = (clip: string, completed = false): PawnMovementTick => ({ deltaSeconds: .1, yawRadians: 0,
  channel: { clip, rate: 1, elapsedSeconds: 0, completed, isLoadedClip: () => true } });

function variablesOf(pawnPackage: AssetPackage, weaponType: () => WeaponAnimTypeRead | null) {
  const locomotion = createPawnLocomotionAnimation({ animationRates: undefined, families: memoizedAnimationFamilyClipsOrFailure(pawnPackage), weaponType, runStart: () => npcRunsFromFirstTick });
  const rows = pawnLocomotionVariables(locomotion, locomotionClips);
  return { locomotion, value: (name: string) => rows.find(row => row.name === name)!.value(), rows };
}

describe("pawn locomotion developer sheet variables", () => {
  it("inspects the CurWeaponType the owner reads, and null until it resolves", () => {
    let read: WeaponAnimTypeRead | null = null;
    const { locomotion } = variablesOf(servedFamiliesPackage, () => read);
    expect(locomotion.inspection().curWeaponType).toBeNull();
    read = { status: "unresolved", reason: "weapongrp-not-in-catalog" };
    expect(locomotion.inspection().curWeaponType).toBeNull();
    read = { status: "resolved", weaponType: 1 };
    expect(locomotion.inspection().curWeaponType).toBe(1);
  });

  it("shows the kept current clip and the open gaps before the first CurWeaponType read, then the selected families clips", () => {
    let read: WeaponAnimTypeRead | null = null;
    const { locomotion, value, rows } = variablesOf(servedFamiliesPackage, () => read);
    expect(value("movement.runClip")).toBe("no selection yet");
    locomotion.tickMoving({ ...stationaryTick("Wait_Hand_MFighter"), gait: "run" });
    expect(value("movement.runClip")).toBe("current clip kept (run-anim-weapon-type-unread)");
    expect(value("movement.namedGaps").split(", ").slice(0, 2)).toEqual(["pawn-weapon-type-unread", "pawn-construction-clip-untraced"]);
    read = { status: "resolved", weaponType: 0 };
    locomotion.tickMoving({ ...stationaryTick("Wait_Hand_MFighter"), gait: "run" });
    expect(value("movement.runClip")).toBe("Run_Hand_MFighter (RunAnimName[0])");
    locomotion.tickMoving({ ...stationaryTick("Run_Hand_MFighter"), gait: "run" });
    expect(value("movement.runClip"))
      .toBe("Run_Hand_MFighter (RunAnimName[0]); this tick current sequence kept (RunAnimName[0]: channel-sequence-already-playing)");
    expect(value("movement.namedGaps").split(", ")).not.toContain("pawn-weapon-type-unread");
    expect(Object.fromEntries(rows.map(row => [row.name, row.status]))).toEqual({ "movement.walkClip": "native", "movement.runClip": "native",
      "movement.runStart": "native", "movement.waitType": "native", "movement.dead": "native", "movement.updateMovementAnimGate": "native",
      "movement.waitClip": "native", "movement.clipRate": "unverified", "movement.namedGaps": "unverified" });
    expect(value("movement.runStart")).toBe(`runs from the first tick; MoveTimer ${Math.fround(.3)} s`);
    expect(rows.find(row => row.name === "movement.runStart")!.source).toContain("rea-deliveries/20261228-run-wait-rw2 q1.json");
    expect(rows.find(row => row.name === "movement.runClip")!.source).toBe("RunAnimName[CurWeaponType] (0x10341640); a gap keeps the current channel 0 clip");
  });

  it("reads WaitType, bDead, the gate and the wait pose clips live through sit, AnimEnd and die", () => {
    const { locomotion, value } = variablesOf(servedWaitPosePackage, () => ({ status: "resolved", weaponType: 0 }));
    expect([value("movement.waitType"), value("movement.dead"), value("movement.updateMovementAnimGate"), value("movement.waitClip")]).toEqual([
      "1 (standing)", "false", "0 (clear: UpdateMovementAnimation runs)", "transition no selection yet; PlayWaiting no selection yet; wait no selection yet"]);
    locomotion.changeWaitType("sit");
    locomotion.tickStationary(stationaryTick("Wait_Hand_MFighter"));
    expect([value("movement.waitType"), value("movement.updateMovementAnimGate"), value("movement.waitClip")]).toEqual([
      "0 (sitting)", "1 (set by a play-once clip: a standing pawn skips UpdateMovementAnimation until AnimEnd)",
      "transition Sit_MFighter (SitAnimName[0]) after sit; PlayWaiting no selection yet; wait no selection yet"]);
    locomotion.tickStationary(stationaryTick("Sit_MFighter", true));
    expect(value("movement.updateMovementAnimGate")).toBe("0 (clear: UpdateMovementAnimation runs)");
    expect(value("movement.waitClip")).toBe("transition Sit_MFighter (SitAnimName[0]) after sit; PlayWaiting SitWait_MFighter (SitWaitAnimName[0]); "
      + "wait SitWait_MFighter (SitWaitAnimName[0])");
    locomotion.die();
    locomotion.tickStationary(stationaryTick("SitWait_MFighter"));
    expect([value("movement.waitType"), value("movement.dead")]).toEqual(["0 (sitting)", "true"]);
    expect(value("movement.waitClip")).toMatch(/^transition Death_MFighter \(DeathAnimName\[0\]\) after die; /);
  });

  it("lists the sit, stand, death, fake death, Rebirth and PlayWaiting rates with the clip rates", () => {
    const { value, rows } = variablesOf(servedWaitPosePackage, () => ({ status: "resolved", weaponType: 0 }));
    expect(value("movement.clipRate").split("; ").slice(4)).toEqual(["sit and stand source rate (unserved: pawn-sit-stand-anim-rate-unserved)",
      "death 1", "fake death, fake death end and Rebirth source rate (unserved: move-multiplier-unserved)",
      "PlayWaiting 1, then wait"]);
    const clipRateSource = rows.find(row => row.name === "movement.clipRate")!.source;
    expect(clipRateSource).toContain("OnChangeWaitType 0x1049bbc0 plays SitAnimName[w] at GetSitAnimRate()");
    expect(clipRateSource).toContain("OnDie 0x10490b50 plays its death clip at 1.0 (fld1 0x10490c26) and OnRevive 0x10491260");
    expect(clipRateSource).toContain("LineagePawn.AnimateStanding: LoopIfNeeded(GetCurWaitAnimName(), 1.0, 0.2)");
  });

  it("lists the run and wait families gaps for a package that serves no animation families", () => {
    const { locomotion, value } = variablesOf(servedFMagicPackageWithoutFamilies, () => ({ status: "resolved", weaponType: 0 }));
    locomotion.tickStationary(stationaryTick("Wait_Hand_FMagic"));
    expect(value("movement.namedGaps").split(", ")).toEqual(expect.arrayContaining(["run-anim-families-unavailable", "wait-anim-families-unavailable"]));
  });
});
