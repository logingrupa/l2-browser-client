import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createPawnLocomotionAnimation } from "../../src/animation/pawnLocomotionAnimation";
import { linkedSkeletalMeshEquipmentReadPendingReason } from "../../src/animation/pawnLinkedSkeletalMesh";
import { createPawnSameAnimCheck, freezeAnimAtPosition, type PawnSameAnimChannel, type PawnSameAnimCheckInputs } from "../../src/animation/pawnSameAnimCheck";
import { memoizedAnimationFamilyClipsOrFailure } from "../../src/assets/native/nativeAnimationFamilyClips";
import { npcRunsFromFirstTick } from "../../src/scene/world/movement/core/pawnRunStart";
import {
  animationFamiliesDocument, packageWithAnimationFamilies, servedMFighterHandCombatWaitWalkAndTurnReferences, servedMFighterHandWaitPoseReferences,
  servedMFighterRunAndWaitReferences,
} from "./support/nativeAnimationFamiliesFixture";

const rw16ManifestSha256 = "1f836275c6d51b1afdc71958005e76d0ddf834337ffa61137d9e2025f83a59e5";
const rw16Citation = "rea-deliveries/20261231-wait-movement-rw16 (manifest 1f836275) ticks.jsonl 4ac296ef";
const deathWaitFrameCountOfRw16Two = 2;
const sitWaitMFighterFrameCountOfLast14 = 7;
const sitWaitFFighterFrameCountOfLast14 = 8;
const tickColumnDigits = 4;

interface LinkedMeshColumnEntry {
  readonly instance: string;
  readonly b4: number;
  readonly b8: number;
}

type TickRow = readonly [caseName: string, tick: number, ms: number, clip: string, frame: number, rate: number, loop: number, action62c: number,
  same164c: number, samePose16c4: number, ...rest: unknown[]];

function fixtureBytes(fileName: string): Buffer {
  return readFileSync(new URL(`../fixtures/wait-movement-rw16/${fileName}`, import.meta.url));
}

function pinnedTickRows(): readonly TickRow[] {
  const manifestBytes = fixtureBytes("manifest.json");
  expect(createHash("sha256").update(manifestBytes).digest("hex")).toBe(rw16ManifestSha256);
  const bytes = fixtureBytes("ticks.jsonl");
  const pinned = (JSON.parse(manifestBytes.toString("utf8")) as { files: Record<string, string> }).files["ticks.jsonl"];
  expect(createHash("sha256").update(bytes).digest("hex")).toBe(pinned);
  const [header, ...rows] = bytes.toString("utf8").split("\n").filter(line => line.length > 0).map(line => JSON.parse(line) as TickRow);
  expect(header?.slice(0, 10)).toEqual(["case", "tick", "ms", "clip", "frame", "rate", "loop", "action62c", "same164c", "samePose16c4"]);
  return rows;
}

const tickRows = pinnedTickRows();
const rowsOfCase = (caseName: string) => tickRows.filter(row => row[0] === caseName);
const rowAt = (caseName: string, tick: number) => {
  const row = rowsOfCase(caseName).find(candidate => candidate[1] === tick);
  if (row === undefined) throw new Error(`${caseName} has no tick ${tick}`);
  return row;
};
const clipStateOf = (row: TickRow) => [row[1], row[3], row[4], row[5]];
const calledFreezeAnimAt = (row: TickRow) => (row[21] as readonly (readonly unknown[])[]).some(call => call[0] === "FreezeAnimAt");
const linkedSkeletalMeshBlocksAt = (row: TickRow) => (row[20] as readonly LinkedMeshColumnEntry[])
  .some(entry => entry.instance === "ExtraSkeletalMeshInstance" && (entry.b4 | entry.b8) === 0);
const deathWaitPastFrameZero: PawnSameAnimChannel = { clip: "DeathWait_MFighter", position: .08, channelRate: 15, frameCount: deathWaitFrameCountOfRw16Two,
  animating: true };

function channelLeftBy(row: TickRow, frameCount: number): PawnSameAnimChannel {
  const [, , , clip, frame, rate] = row;
  return { clip, position: frame, channelRate: rate, frameCount, animating: frame < 0 || rate !== 0 };
}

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
    const rows = rowsOfCase("remote dies"), deathWaitStart = rows.findIndex(row => row[3] === "DeathWait_MFighter");
    expect(clipStateOf(rows[deathWaitStart - 1]!)).toEqual([831, "Death_MFighter", 0.9798, 0.2941]);
    expect(clipStateOf(rows[deathWaitStart]!)).toEqual([832, "DeathWait_MFighter", -0.4919, 15]);
    const locomotion = deadMFighterLocomotion();
    const frozenTicks: number[] = [];
    for (let index = deathWaitStart + 1; index < rows.length; index += 1) {
      const previous = rows[index - 1]!, row = rows[index]!;
      expect(row[1], "consecutive ticks").toBe(previous[1] + 1);
      const outcome = locomotion.checkSameAnim(channelLeftBy(previous, deathWaitFrameCountOfRw16Two));
      expect(locomotion.inspection().sameAnim, `tick ${row[1]}`).toEqual({ samePoseStat: row[9], sameAnim: (row[8] & 2) === 2 });
      expect(outcome.kind === "freeze", `tick ${row[1]} FreezeAnimAt`).toBe(calledFreezeAnimAt(row));
      if (outcome.kind === "freeze") { frozenTicks.push(row[1]); expect(outcome.position).toBe(row[4]); }
    }
    expect(frozenTicks).toEqual([877]);
    expect(rowAt("remote dies", 875)[4]).toBe(0.018);
    expect(rowAt("remote dies", 876)[9]).toBe(1);
    expect(clipStateOf(rows.at(-1)!)).toEqual([1278, "DeathWait_MFighter", 1, 0]);
  });

  it("RW16-1/RW16-3: the freeze position is clamp(F(F(rate * N) / N), 0, 1) for the store SitWait clips of MFighter and FFighter", () => {
    const cases = [
      { caseName: "remote store start: CharInfo with store 1", countedTick: 678, frameCount: sitWaitMFighterFrameCountOfLast14 },
      { caseName: "skirt in the store, fixture sets +0xb4 to 1", countedTick: 1098, frameCount: sitWaitFFighterFrameCountOfLast14 },
    ];
    for (const { caseName, countedTick, frameCount } of cases) {
      const counted = rowAt(caseName, countedTick), frozen = rowAt(caseName, countedTick + 1);
      expect([counted[9], frozen[9], frozen[8], frozen[5]]).toEqual([1, 2, 2, 0]);
      const check = createPawnSameAnimCheck();
      expect(check.check(holdingOn(channelLeftBy(counted, frameCount)))).toEqual({ kind: "none" });
      const outcome = check.check(holdingOn(channelLeftBy(counted, frameCount)));
      expect(outcome).toEqual({ kind: "freeze", position: freezeAnimAtPosition(Math.fround(counted[5] * frameCount), frameCount) });
      if (outcome.kind === "freeze") expect(outcome.position).toBeCloseTo(frozen[4], tickColumnDigits);
    }
  });

  it("RW16-3: a linked skeletal mesh with a zero cache id clears bSameAnim and keeps SamePoseStat, and a lifted block freezes on its first check", () => {
    const firstStoreTick = rowAt("skirt, GPU skinning, CharInfo with store 1", 926), lastReleasedTick = rowAt("skirt in the store, fixture sets +0xb4 to 0", 1359);
    const rows = tickRows.slice(tickRows.indexOf(firstStoreTick) - 1, tickRows.indexOf(lastReleasedTick) + 1);
    const check = createPawnSameAnimCheck(), frozenTicks: number[] = [];
    for (let index = 1; index < rows.length; index += 1) {
      const previous = rows[index - 1]!, row = rows[index]!;
      expect(row[1], "consecutive ticks").toBe(previous[1] + 1);
      expect(row[7], `tick ${row[1]} store action`).toBe(9);
      const outcome = check.check({ holds: true, linkedSkeletalMeshBlocks: linkedSkeletalMeshBlocksAt(row),
        channel: channelLeftBy(previous, sitWaitFFighterFrameCountOfLast14) });
      expect(check.inspection(), `tick ${row[1]}`).toEqual({ samePoseStat: row[9], sameAnim: (row[8] & 2) === 2 });
      expect(outcome.kind === "freeze", `tick ${row[1]} FreezeAnimAt`).toBe(calledFreezeAnimAt(row));
      if (outcome.kind === "freeze") { frozenTicks.push(row[1]); expect(outcome.position).toBeCloseTo(row[4], tickColumnDigits); }
    }
    expect(frozenTicks).toEqual([1099]);
    expect([rowAt("skirt in the store, fixture sets +0xb4 to 0", 1241)[9], lastReleasedTick[9], lastReleasedTick[5]]).toEqual([2, 2, 0.375]);
    const lifted = check.check(holdingOn(channelLeftBy(lastReleasedTick, sitWaitFFighterFrameCountOfLast14)));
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
    for (let check = 0; check < 3; check += 1) expect(linked.checkSameAnim(deathWaitPastFrameZero)).toEqual({ kind: "none" });
    expect(linked.inspection()).toMatchObject({ sameAnim: { samePoseStat: 0, sameAnim: false }, linkedSkeletalMesh: { status: "linked", itemIds: [7575] } });
    expect(linked.tickStationary(yawChangingTick)).toMatchObject({ kind: "play" });
    expect(linked.inspection().lastPlayed.turn).not.toBeNull();
    const unread = deadMFighterLocomotion();
    endDeathOnDeathWait(unread);
    expect(unread.inspection().linkedSkeletalMesh).toEqual({ status: "unresolved", reasons: [linkedSkeletalMeshEquipmentReadPendingReason] });
    expect(unread.inspection().namedGaps.find(gap => gap.name === "pawn-same-anim-linked-skeletal-mesh-unread")?.detail)
      .toContain(`is not resolved (${linkedSkeletalMeshEquipmentReadPendingReason})`);
    unread.checkSameAnim(deathWaitPastFrameZero);
    expect(unread.checkSameAnim(deathWaitPastFrameZero)).toEqual({ kind: "freeze", position: 1 });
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
    const frozen = rowAt("remote store start: CharInfo with store 1", 830), released = rowAt("remote store change: CharInfo with store 0", 831);
    expect([frozen[9], frozen[5], released[9], released[8], released[4], released[5]]).toEqual([2, 0, 0, 0, frozen[4], 0.4286]);
    const check = createPawnSameAnimCheck();
    check.check(holdingOn(channelLeftBy(frozen, sitWaitMFighterFrameCountOfLast14)));
    check.check(holdingOn(channelLeftBy(frozen, sitWaitMFighterFrameCountOfLast14)));
    expect(check.inspection()).toEqual({ samePoseStat: 2, sameAnim: true });
    expect(channelLeftBy(frozen, sitWaitMFighterFrameCountOfLast14).animating).toBe(false);
    expect(check.check({ holds: false, linkedSkeletalMeshBlocks: false, channel: channelLeftBy(frozen, sitWaitMFighterFrameCountOfLast14) })).toEqual({ kind: "none" });
    expect(check.inspection()).toEqual({ samePoseStat: 0, sameAnim: false });
  });
});
