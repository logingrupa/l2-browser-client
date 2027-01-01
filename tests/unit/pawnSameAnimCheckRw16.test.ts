import { describe, expect, it } from "vitest";
import { idleMeleeAttackAction } from "../../src/animation/meleeAttackAction";
import { createPawnLocomotionAnimation } from "../../src/animation/pawnLocomotionAnimation";
import { linkedSkeletalMeshEquipmentReadPendingReason } from "../../src/animation/pawnLinkedSkeletalMesh";
import { createPawnSameAnimCheck, freezeAnimAtPosition, type PawnSameAnimChannel, type PawnSameAnimCheckInputs } from "../../src/animation/pawnSameAnimCheck";
import { memoizedAnimationFamilyClipsOrFailure } from "../../src/assets/native/nativeAnimationFamilyClips";
import { npcRunsFromFirstTick } from "../../src/scene/world/movement/core/pawnRunStart";
import {
  animationFamiliesDocument, packageWithAnimationFamilies, servedMFighterHandCombatWaitWalkAndTurnReferences, servedMFighterHandWaitPoseReferences,
  servedMFighterRunAndWaitReferences,
} from "./support/nativeAnimationFamiliesFixture";
import {
  rw16CalledFreezeAnimAt, rw16ChannelLeftBy, rw16LinkedSkeletalMeshBlocksAt, rw16RowAt, rw16RowsOfCase, rw16TickRows, sitWaitFFighterFrameCountOfLast14,
  sitWaitMFighterFrameCountOfLast14, type Rw16TickRow,
} from "./support/waitMovementRw16TickRows";

const rw16Citation = "rea-deliveries/20261231-wait-movement-rw16 (manifest 1f836275) ticks.jsonl 4ac296ef";
const deathWaitFrameCountOfRw16Two = 2;
const tickColumnDigits = 4;

const clipStateOf = (row: Rw16TickRow) => [row[1], row[3], row[4], row[5]];
const deathWaitPastFrameZero: PawnSameAnimChannel = { clip: "DeathWait_MFighter", position: .08, channelRate: 15, frameCount: deathWaitFrameCountOfRw16Two,
  animating: true };

function holdingOn(channel: PawnSameAnimChannel): PawnSameAnimCheckInputs {
  return { holds: true, linkedSkeletalMeshBlocks: false, channel };
}

function servedMFighterPackage() {
  return packageWithAnimationFamilies(animationFamiliesDocument([...servedMFighterRunAndWaitReferences,
    ...servedMFighterHandCombatWaitWalkAndTurnReferences, ...servedMFighterHandWaitPoseReferences]));
}

function deadMFighterLocomotion() {
  const locomotion = createPawnLocomotionAnimation({ animationRates: undefined, families: memoizedAnimationFamilyClipsOrFailure(servedMFighterPackage()),
    weaponType: () => ({ status: "resolved", weaponType: 0 }), runStart: () => npcRunsFromFirstTick });
  locomotion.die();
  locomotion.tickStationary({ deltaSeconds: .004, yawRadians: 0, channel: { clip: "Wait_1HS_MFighter", rate: 1, completed: false, isLoadedClip: () => true } });
  return locomotion;
}

describe(`CheckSameAnim SamePoseStat and FreezeAnimAt against the live ticks (${rw16Citation})`, () => {
  it("RW16-2: a dead player on DeathWait counts one check past frame 0, then freezes at the clamped channel rate and stays frozen", () => {
    const rows = rw16RowsOfCase("remote dies"), deathWaitStart = rows.findIndex(row => row[3] === "DeathWait_MFighter");
    expect(clipStateOf(rows[deathWaitStart - 1]!)).toEqual([831, "Death_MFighter", 0.9798, 0.2941]);
    expect(clipStateOf(rows[deathWaitStart]!)).toEqual([832, "DeathWait_MFighter", -0.4919, 15]);
    const locomotion = deadMFighterLocomotion();
    const frozenTicks: number[] = [];
    for (let index = deathWaitStart + 1; index < rows.length; index += 1) {
      const previous = rows[index - 1]!, row = rows[index]!;
      expect(row[1], "consecutive ticks").toBe(previous[1] + 1);
      const outcome = locomotion.checkSameAnim(rw16ChannelLeftBy(previous, deathWaitFrameCountOfRw16Two), idleMeleeAttackAction);
      expect(locomotion.inspection().sameAnim, `tick ${row[1]}`).toEqual({ samePoseStat: row[9], sameAnim: (row[8] & 2) === 2 });
      expect(outcome.kind === "freeze", `tick ${row[1]} FreezeAnimAt`).toBe(rw16CalledFreezeAnimAt(row));
      if (outcome.kind === "freeze") { frozenTicks.push(row[1]); expect(outcome.position).toBe(row[4]); }
    }
    expect(frozenTicks).toEqual([877]);
    expect(rw16RowAt("remote dies", 875)[4]).toBe(0.018);
    expect(rw16RowAt("remote dies", 876)[9]).toBe(1);
    expect(clipStateOf(rows.at(-1)!)).toEqual([1278, "DeathWait_MFighter", 1, 0]);
  });

  it("RW16-1/RW16-3: the freeze position is clamp(F(F(rate * N) / N), 0, 1) for the store SitWait clips of MFighter and FFighter", () => {
    const cases = [
      { caseName: "remote store start: CharInfo with store 1", countedTick: 678, frameCount: sitWaitMFighterFrameCountOfLast14 },
      { caseName: "skirt in the store, fixture sets +0xb4 to 1", countedTick: 1098, frameCount: sitWaitFFighterFrameCountOfLast14 },
    ];
    for (const { caseName, countedTick, frameCount } of cases) {
      const counted = rw16RowAt(caseName, countedTick), frozen = rw16RowAt(caseName, countedTick + 1);
      expect([counted[9], frozen[9], frozen[8], frozen[5]]).toEqual([1, 2, 2, 0]);
      const check = createPawnSameAnimCheck();
      expect(check.check(holdingOn(rw16ChannelLeftBy(counted, frameCount)))).toEqual({ kind: "none" });
      const outcome = check.check(holdingOn(rw16ChannelLeftBy(counted, frameCount)));
      expect(outcome).toEqual({ kind: "freeze", position: freezeAnimAtPosition(Math.fround(counted[5] * frameCount), frameCount) });
      if (outcome.kind === "freeze") expect(outcome.position).toBeCloseTo(frozen[4], tickColumnDigits);
    }
  });

  it("RW16-3: a linked skeletal mesh with a zero cache id clears bSameAnim and keeps SamePoseStat, and a lifted block freezes on its first check", () => {
    const firstStoreTick = rw16RowAt("skirt, GPU skinning, CharInfo with store 1", 926), lastReleasedTick = rw16RowAt("skirt in the store, fixture sets +0xb4 to 0", 1359);
    const rows = rw16TickRows.slice(rw16TickRows.indexOf(firstStoreTick) - 1, rw16TickRows.indexOf(lastReleasedTick) + 1);
    const check = createPawnSameAnimCheck(), frozenTicks: number[] = [];
    for (let index = 1; index < rows.length; index += 1) {
      const previous = rows[index - 1]!, row = rows[index]!;
      expect(row[1], "consecutive ticks").toBe(previous[1] + 1);
      expect(row[7], `tick ${row[1]} store action`).toBe(9);
      const outcome = check.check({ holds: true, linkedSkeletalMeshBlocks: rw16LinkedSkeletalMeshBlocksAt(row),
        channel: rw16ChannelLeftBy(previous, sitWaitFFighterFrameCountOfLast14) });
      expect(check.inspection(), `tick ${row[1]}`).toEqual({ samePoseStat: row[9], sameAnim: (row[8] & 2) === 2 });
      expect(outcome.kind === "freeze", `tick ${row[1]} FreezeAnimAt`).toBe(rw16CalledFreezeAnimAt(row));
      if (outcome.kind === "freeze") { frozenTicks.push(row[1]); expect(outcome.position).toBeCloseTo(row[4], tickColumnDigits); }
    }
    expect(frozenTicks).toEqual([1099]);
    expect([rw16RowAt("skirt in the store, fixture sets +0xb4 to 0", 1241)[9], lastReleasedTick[9], lastReleasedTick[5]]).toEqual([2, 2, 0.375]);
    const lifted = check.check(holdingOn(rw16ChannelLeftBy(lastReleasedTick, sitWaitFFighterFrameCountOfLast14)));
    expect(lifted).toEqual({ kind: "freeze", position: freezeAnimAtPosition(Math.fround(.375 * sitWaitFFighterFrameCountOfLast14), sitWaitFFighterFrameCountOfLast14) });
    expect(check.inspection()).toEqual({ samePoseStat: 2, sameAnim: true });
  });

  it("RW16-3: a dead player with a linked skeletal mesh never freezes and turns, an NPC ignores the input, and an unread player mesh list keeps the hold under a named gap", () => {
    const yawChangingTick = { deltaSeconds: .004, yawRadians: .1, channel: { clip: "DeathWait_MFighter", rate: 1, completed: false, isLoadedClip: () => true } };
    const endDeathOnDeathWait = (locomotion: ReturnType<typeof deadMFighterLocomotion>) => expect(locomotion.tickStationary({ deltaSeconds: .004,
      yawRadians: 0, channel: { clip: "Death_MFighter", rate: 1, completed: true, isLoadedClip: () => true } })).toMatchObject({ clip: "DeathWait_MFighter" });
    const linked = deadMFighterLocomotion();
    endDeathOnDeathWait(linked);
    linked.setLinkedSkeletalMesh({ status: "linked", itemIds: [7575] });
    for (let check = 0; check < 3; check += 1) expect(linked.checkSameAnim(deathWaitPastFrameZero, idleMeleeAttackAction)).toEqual({ kind: "none" });
    expect(linked.inspection()).toMatchObject({ sameAnim: { samePoseStat: 0, sameAnim: false }, linkedSkeletalMesh: { status: "linked", itemIds: [7575] } });
    expect(linked.tickStationary(yawChangingTick)).toMatchObject({ kind: "play" });
    expect(linked.inspection().lastPlayed.turn).not.toBeNull();
    const unread = deadMFighterLocomotion();
    endDeathOnDeathWait(unread);
    expect(unread.inspection().linkedSkeletalMesh).toEqual({ status: "unresolved", reasons: [linkedSkeletalMeshEquipmentReadPendingReason] });
    expect(unread.inspection().namedGaps.find(gap => gap.name === "pawn-same-anim-linked-skeletal-mesh-unread")?.detail)
      .toContain(`is not resolved (${linkedSkeletalMeshEquipmentReadPendingReason})`);
    unread.checkSameAnim(deathWaitPastFrameZero, idleMeleeAttackAction);
    expect(unread.checkSameAnim(deathWaitPastFrameZero, idleMeleeAttackAction)).toEqual({ kind: "freeze", position: 1 });
    expect(unread.tickStationary(yawChangingTick)).toEqual({ kind: "keep" });
    unread.setLinkedSkeletalMesh({ status: "none" });
    expect(unread.inspection().namedGaps.map(gap => gap.name)).not.toContain("pawn-same-anim-linked-skeletal-mesh-unread");
    const npc = createPawnLocomotionAnimation({ animationRates: undefined, families: memoizedAnimationFamilyClipsOrFailure(servedMFighterPackage()),
      weaponType: () => ({ status: "resolved", weaponType: 0 }), runStart: () => npcRunsFromFirstTick,
      npcPawn: { npcSpeed: () => ({ status: "unread" }) } });
    npc.setLinkedSkeletalMesh({ status: "linked", itemIds: [7575] });
    expect(npc.inspection().linkedSkeletalMesh).toBeNull();
    expect(npc.inspection().namedGaps.map(gap => gap.name)).not.toContain("pawn-same-anim-linked-skeletal-mesh-unread");
  });

  it("RW16-1: a normal unhold resets SamePoseStat and bSameAnim, and a held channel that no longer animates is not frozen again", () => {
    const frozen = rw16RowAt("remote store start: CharInfo with store 1", 830), released = rw16RowAt("remote store change: CharInfo with store 0", 831);
    expect([frozen[9], frozen[5], released[9], released[8], released[4], released[5]]).toEqual([2, 0, 0, 0, frozen[4], 0.4286]);
    const check = createPawnSameAnimCheck();
    check.check(holdingOn(rw16ChannelLeftBy(frozen, sitWaitMFighterFrameCountOfLast14)));
    check.check(holdingOn(rw16ChannelLeftBy(frozen, sitWaitMFighterFrameCountOfLast14)));
    expect(check.inspection()).toEqual({ samePoseStat: 2, sameAnim: true });
    expect(rw16ChannelLeftBy(frozen, sitWaitMFighterFrameCountOfLast14).animating).toBe(false);
    expect(check.check({ holds: false, linkedSkeletalMeshBlocks: false, channel: rw16ChannelLeftBy(frozen, sitWaitMFighterFrameCountOfLast14) })).toEqual({ kind: "none" });
    expect(check.inspection()).toEqual({ samePoseStat: 0, sameAnim: false });
  });
});
