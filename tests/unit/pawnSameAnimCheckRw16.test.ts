import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createPawnLocomotionAnimation } from "../../src/animation/pawnLocomotionAnimation";
import { createPawnSameAnimCheck, freezeAnimAtPosition, type PawnSameAnimChannel } from "../../src/animation/pawnSameAnimCheck";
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

function channelLeftBy(row: TickRow, frameCount: number): PawnSameAnimChannel {
  const [, , , clip, frame, rate] = row;
  return { clip, position: frame, channelRate: rate, frameCount, animating: frame < 0 || rate !== 0 };
}

function deadMFighterLocomotion() {
  const servedPackage = packageWithAnimationFamilies(animationFamiliesDocument([...servedMFighterRunAndWaitReferences,
    ...servedMFighterHandCombatWaitWalkAndTurnReferences, ...servedMFighterHandWaitPoseReferences]));
  const locomotion = createPawnLocomotionAnimation({ animationRates: undefined, families: memoizedAnimationFamilyClipsOrFailure(servedPackage),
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
      expect(check.check(true, channelLeftBy(counted, frameCount))).toEqual({ kind: "none" });
      const outcome = check.check(true, channelLeftBy(counted, frameCount));
      expect(outcome).toEqual({ kind: "freeze", position: freezeAnimAtPosition(Math.fround(counted[5] * frameCount), frameCount) });
      if (outcome.kind === "freeze") expect(outcome.position).toBeCloseTo(frozen[4], tickColumnDigits);
    }
  });

  it("RW16-1: a normal unhold resets SamePoseStat and bSameAnim, and a held channel that no longer animates is not frozen again", () => {
    const frozen = rowAt("remote store start: CharInfo with store 1", 830), released = rowAt("remote store change: CharInfo with store 0", 831);
    expect([frozen[9], frozen[5], released[9], released[8], released[4], released[5]]).toEqual([2, 0, 0, 0, frozen[4], 0.4286]);
    const check = createPawnSameAnimCheck();
    check.check(true, channelLeftBy(frozen, sitWaitMFighterFrameCountOfLast14));
    check.check(true, channelLeftBy(frozen, sitWaitMFighterFrameCountOfLast14));
    expect(check.inspection()).toEqual({ samePoseStat: 2, sameAnim: true });
    expect(channelLeftBy(frozen, sitWaitMFighterFrameCountOfLast14).animating).toBe(false);
    expect(check.check(false, channelLeftBy(frozen, sitWaitMFighterFrameCountOfLast14))).toEqual({ kind: "none" });
    expect(check.inspection()).toEqual({ samePoseStat: 0, sameAnim: false });
  });
});
