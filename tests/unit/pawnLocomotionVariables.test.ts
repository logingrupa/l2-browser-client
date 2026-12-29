import { describe, expect, it } from "vitest";
import { npcRunsFromFirstTick } from "../../src/scene/world/movement/core/pawnRunStart";
import { createPawnLocomotionAnimation, type PawnMovementTick } from "../../src/animation/pawnLocomotionAnimation";
import type { WeaponAnimTypeRead } from "../../src/assets/native/skillAnimationSelection";
import type { AssetPackage } from "../../src/assets/package/readAssetPackage";
import { pawnLocomotionVariables } from "../../src/runtime/pawnLocomotionVariables";
import {
  animationFamiliesDocument, packageWithAnimationFamilies, servedMFighterHandCombatWaitWalkAndTurnReferences, servedMFighterRunAndWaitReferences,
} from "./support/nativeAnimationFamiliesFixture";

const servedFamiliesPackage = packageWithAnimationFamilies(animationFamiliesDocument([...servedMFighterRunAndWaitReferences,
  ...servedMFighterHandCombatWaitWalkAndTurnReferences]));
const servedFMagicPackageWithoutFamilies = { manifest: { id: "interlude:assembly:character-9" } as AssetPackage["manifest"], files: new Map() } as AssetPackage;
const locomotionClips = { walkClip: "Walk_Hand_MFighter", runClip: "Run_Hand_MFighter", walkSource: "footstep-pair", reason: null } as const;
const stationaryTick = (clip: string): PawnMovementTick => ({ deltaSeconds: .1, yawRadians: 0, channel: { clip, rate: 1, completed: false, isLoadedClip: () => true } });

function variablesOf(pawnPackage: AssetPackage, weaponType: () => WeaponAnimTypeRead | null) {
  const locomotion = createPawnLocomotionAnimation({ animationRates: undefined, pawnPackage, weaponType, runStart: () => npcRunsFromFirstTick });
  const rows = pawnLocomotionVariables(locomotion, locomotionClips);
  return { locomotion, value: (name: string) => rows.find(row => row.name === name)!.value(), rows };
}

describe("pawn locomotion developer sheet variables", () => {
  it("shows the kept current clip and the open gaps before the first CurWeaponType read, then the selected families clips", () => {
    let read: WeaponAnimTypeRead | null = null;
    const { locomotion, value, rows } = variablesOf(servedFamiliesPackage, () => read);
    expect(value("movement.runClip")).toBe("no selection yet");
    locomotion.tickMoving({ ...stationaryTick("Wait_Hand_MFighter"), gait: "run" });
    expect(value("movement.runClip")).toBe("current clip kept (run-anim-weapon-type-unread)");
    expect(value("movement.namedGaps").split(", ").slice(0, 2)).toEqual(["pawn-weapon-type-unread", "pawn-construction-clip-profile-wait-index-zero"]);
    read = { status: "resolved", weaponType: 0 };
    locomotion.tickMoving({ ...stationaryTick("Wait_Hand_MFighter"), gait: "run" });
    expect(value("movement.runClip")).toBe("Run_Hand_MFighter (RunAnimName[0])");
    locomotion.tickMoving({ ...stationaryTick("Run_Hand_MFighter"), gait: "run" });
    expect(value("movement.runClip"))
      .toBe("Run_Hand_MFighter (RunAnimName[0]); this tick current sequence kept (RunAnimName[0]: channel-sequence-already-playing)");
    expect(value("movement.namedGaps").split(", ")).not.toContain("pawn-weapon-type-unread");
    expect(Object.fromEntries(rows.map(row => [row.name, row.status]))).toEqual({ "movement.walkClip": "native", "movement.runClip": "native",
      "movement.runStart": "native", "movement.clipRate": "unverified", "movement.namedGaps": "unverified" });
    expect(value("movement.runStart")).toBe(`runs from the first tick; MoveTimer ${Math.fround(.3)} s`);
    expect(rows.find(row => row.name === "movement.runStart")!.source).toContain("rea-deliveries/20261228-run-wait-rw2 q1.json");
    expect(rows.find(row => row.name === "movement.runClip")!.source).toBe("RunAnimName[CurWeaponType] (0x10341640); a gap keeps the current channel 0 clip");
  });

  it("lists the run and wait families gaps for a package that serves no animation families", () => {
    const { locomotion, value } = variablesOf(servedFMagicPackageWithoutFamilies, () => ({ status: "resolved", weaponType: 0 }));
    locomotion.tickStationary(stationaryTick("Wait_Hand_FMagic"));
    expect(value("movement.namedGaps").split(", ")).toEqual(expect.arrayContaining(["run-anim-families-unavailable", "wait-anim-families-unavailable"]));
  });
});
