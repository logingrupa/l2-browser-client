import { describe, expect, it } from "vitest";
import { idleMeleeAttackAction, type PawnNativeActionState } from "../../src/animation/meleeAttackAction";
import { createPawnLocomotionAnimation, type PawnLocomotionAnimation } from "../../src/animation/pawnLocomotionAnimation";
import { freezeAnimAtPosition } from "../../src/animation/pawnSameAnimCheck";
import { runPrivateStoreReader, type PrivateStoreAction } from "../../src/animation/privateStoreAction";
import { memoizedAnimationFamilyClipsOrFailure } from "../../src/assets/native/nativeAnimationFamilyClips";
import { npcRunsFromFirstTick } from "../../src/scene/world/movement/core/pawnRunStart";
import type { PrivateStoreType } from "../../src/world/worldTypes";
import {
  animationFamiliesDocument, packageWithAnimationFamilies, servedMFighterHandCombatWaitWalkAndTurnReferences, servedMFighterHandWaitPoseReferences,
  servedMFighterRunAndWaitReferences,
} from "./support/nativeAnimationFamiliesFixture";
import {
  rw16CalledFreezeAnimAt, rw16ChannelLeftBy, rw16RowsOfCase, rw16SameAnimOf, rw16TickRows, sitWaitFFighterFrameCountOfLast14,
  sitWaitMFighterFrameCountOfLast14, type Rw16TickRow,
} from "./support/waitMovementRw16TickRows";

const rw16Citation = "rea-deliveries/20261231-wait-movement-rw16 (manifest 1f836275) RW16-1 q1.json 21044deb, RW16-3 q3.json 085398d5, ticks.jsonl 4ac296ef";
const tickColumnDigits = 4;
const sitWaitFFighterReference = { key: "SitWaitAnimName[0]", line: 13, reference: "SitWait_FFighter", selectionPath: "base-class-direct-getter",
  status: "exact", matchingExportedClips: [{ name: "SitWait_FFighter" }] };

type CaseInput = { readonly storeType: PrivateStoreType } | { readonly stand: true } | { readonly none: true };

interface StoreReplayPawn {
  readonly locomotion: PawnLocomotionAnimation;
  action(): PawnNativeActionState;
  readPrivateStoreType(storeType: PrivateStoreType): void;
  stand(): void;
}

function storeReplayPawn(references: readonly unknown[], sitting: boolean): StoreReplayPawn {
  const locomotion = createPawnLocomotionAnimation({ animationRates: undefined,
    families: memoizedAnimationFamilyClipsOrFailure(packageWithAnimationFamilies(animationFamiliesDocument(references))),
    weaponType: () => ({ status: "resolved", weaponType: 0 }), runStart: () => npcRunsFromFirstTick });
  if (sitting) {
    locomotion.changeWaitType("sit");
    locomotion.tickStationary({ deltaSeconds: .004, yawRadians: 0, channel: { clip: "Wait_Hand_MFighter", rate: 1, completed: false, isLoadedClip: () => true } });
  }
  let action: PawnNativeActionState = idleMeleeAttackAction;
  const stopNativeAction = () => { action = idleMeleeAttackAction; };
  const owner = { action: () => action, holdPrivateStoreAction: (held: PrivateStoreAction) => { action = { process: "private-store", action: held, targetHeld: true }; } };
  return { locomotion, action: () => action, readPrivateStoreType: storeType => runPrivateStoreReader(storeType, owner, stopNativeAction),
    stand() { stopNativeAction(); locomotion.changeWaitType("stand"); } };
}

const mFighterReferences = [...servedMFighterRunAndWaitReferences, ...servedMFighterHandCombatWaitWalkAndTurnReferences, ...servedMFighterHandWaitPoseReferences];

interface ReplayedTicks {
  readonly frozenTicks: readonly number[];
  readonly checkedTicks: number;
}

function replayCases(pawn: StoreReplayPawn, cases: readonly (readonly [caseName: string, input: CaseInput])[], frameCount: number): ReplayedTicks {
  const rows = cases.flatMap(([caseName]) => rw16RowsOfCase(caseName));
  const inputOfFirstTick = new Map(cases.map(([caseName, input]) => [rw16RowsOfCase(caseName)[0]!, input]));
  let previous: Rw16TickRow = rw16TickRows[rw16TickRows.indexOf(rows[0]!) - 1]!;
  const frozenTicks: number[] = [];
  for (const row of rows) {
    expect(row[1], "consecutive ticks").toBe(previous[1] + 1);
    const input = inputOfFirstTick.get(row);
    if (input !== undefined && "storeType" in input) pawn.readPrivateStoreType(input.storeType);
    else if (input !== undefined && "stand" in input) pawn.stand();
    const action = pawn.action();
    expect(action.process === "untraced" ? null : action.action, `tick ${row[1]} +0x62c`).toBe(row[7]);
    const outcome = pawn.locomotion.checkSameAnim(rw16ChannelLeftBy(previous, frameCount), action);
    expect(pawn.locomotion.inspection().sameAnim, `${row[0]} tick ${row[1]}`).toEqual(rw16SameAnimOf(row));
    expect(outcome.kind === "freeze", `tick ${row[1]} FreezeAnimAt`).toBe(rw16CalledFreezeAnimAt(row));
    if (outcome.kind === "freeze") {
      frozenTicks.push(row[1]);
      expect(outcome.position).toBe(freezeAnimAtPosition(Math.fround(previous[5] * frameCount), frameCount));
      expect(outcome.position).toBeCloseTo(row[4], tickColumnDigits);
    }
    previous = row;
  }
  return { frozenTicks, checkedTicks: rows.length };
}

describe(`CheckSameAnim store branch fed the private store action, tick by tick against the live capture (${rw16Citation})`, () => {
  it("a sitting remote MFighter counts one check after CharInfo store 1, freezes SitWait on the next, releases at store 0, and stays frozen from store 3 through 5, 8, 7, 0, 2, 4 and 6 until the stand packet", () => {
    const replayed = replayCases(storeReplayPawn(mFighterReferences, true), [
      ["remote store start: CharInfo with store 1", { storeType: 1 }], ["remote store change: CharInfo with store 0", { storeType: 0 }],
      ["remote CharInfo with store 3", { storeType: 3 }], ["remote CharInfo with store 5", { storeType: 5 }], ["remote CharInfo with store 8", { storeType: 8 }],
      ["remote CharInfo with store 7", { storeType: 7 }], ["remote CharInfo with store 0", { storeType: 0 }], ["remote CharInfo with store 2", { storeType: 2 }],
      ["remote CharInfo with store 4", { storeType: 4 }], ["remote CharInfo with store 6", { storeType: 6 }],
      ["remote stand packet after store 7", { stand: true }]], sitWaitMFighterFrameCountOfLast14);
    expect(replayed).toEqual({ frozenTicks: [679, 981], checkedTicks: 1676 - 678 + 1 });
  });

  it("the own standing pawn takes actions 10 and 9 from UserInfo and is never held, and the observer packets leave it", () => {
    const replayed = replayCases(storeReplayPawn(mFighterReferences, false), [
      ["own UserInfo with store 7", { storeType: 7 }], ["own UserInfo with store 0", { storeType: 0 }], ["own observer end packet", { none: true }],
      ["own UserInfo with store 1", { storeType: 1 }], ["own UserInfo with store 0 again", { storeType: 0 }]], sitWaitMFighterFrameCountOfLast14);
    expect(replayed).toEqual({ frozenTicks: [], checkedTicks: 839 - 149 + 1 });
  });

  it("a standing bow pawn in the store is not held, and a sitting pawn with a linked bow or skirt mesh never freezes with GPU or CPU skinning", () => {
    const standingBow = replayCases(storeReplayPawn(mFighterReferences, false), [["draconic bow, standing, CharInfo with store 1", { storeType: 1 }]],
      sitWaitMFighterFrameCountOfLast14);
    expect(standingBow.frozenTicks).toEqual([]);
    const linkedCases = [
      { caseName: "bow, CPU skinning, CharInfo with store 1", references: mFighterReferences, itemId: 7575, frameCount: sitWaitMFighterFrameCountOfLast14 },
      { caseName: "skirt, GPU skinning, CharInfo with store 1", references: [sitWaitFFighterReference], itemId: 6408, frameCount: sitWaitFFighterFrameCountOfLast14 },
      { caseName: "skirt, CPU skinning, CharInfo with store 1", references: [sitWaitFFighterReference], itemId: 6408, frameCount: sitWaitFFighterFrameCountOfLast14 },
    ];
    for (const { caseName, references, itemId, frameCount } of linkedCases) {
      const linked = storeReplayPawn(references, true);
      linked.locomotion.setLinkedSkeletalMesh({ status: "linked", itemIds: [itemId] });
      expect(replayCases(linked, [[caseName, { storeType: 1 }]], frameCount).frozenTicks, caseName).toEqual([]);
      const unlinked = storeReplayPawn(references, true);
      unlinked.locomotion.setLinkedSkeletalMesh({ status: "none" });
      unlinked.readPrivateStoreType(1);
      const [first, second] = rw16RowsOfCase(caseName);
      unlinked.locomotion.checkSameAnim(rw16ChannelLeftBy(first!, frameCount), unlinked.action());
      expect(unlinked.locomotion.checkSameAnim(rw16ChannelLeftBy(second!, frameCount), unlinked.action()).kind, `${caseName} without the linked mesh`).toBe("freeze");
    }
  });
});
