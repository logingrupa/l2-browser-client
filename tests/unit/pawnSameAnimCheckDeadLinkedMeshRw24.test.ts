import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { idleMeleeAttackAction } from "../../src/animation/meleeAttackAction";
import { linkedSkeletalMeshOfItem, noLinkedSkeletalMesh, type PawnLinkedSkeletalMeshRead } from "../../src/animation/pawnLinkedSkeletalMesh";
import { createPawnLocomotionAnimation, type PawnChannelZero } from "../../src/animation/pawnLocomotionAnimation";
import type { PawnSameAnimChannel } from "../../src/animation/pawnSameAnimCheck";
import { memoizedAnimationFamilyClipsOrFailure } from "../../src/assets/native/nativeAnimationFamilyClips";
import { resolveWeaponAttachRenderSlots, type WeaponAttachIdMode } from "../../src/assets/native/nativeWeaponAttachSlot";
import { bothHandsEquipmentSlot } from "../../src/world/handEquipmentSlots";
import { npcRunsFromFirstTick } from "../../src/scene/world/movement/core/pawnRunStart";
import { sourceHeadingToWorldYaw } from "../../src/world/sourceFrame";
import { servedWeapongrpRowOfItem } from "../fixtures/weaponAttachFixture";
import { packageWithAnimationFamilies } from "./support/nativeAnimationFamiliesFixture";
import { pinnedMovementFollowupsRw24FixtureText } from "./support/movementFollowupsRw24Fixture";
import { sameAnimChannelLeftByLiveTick } from "./support/sameAnimLiveTickChannel";
import { pinnedWalkNameBodies } from "./support/waitMovementRw13Fixture";

const rw24Citation = "rea-deliveries/20270101-movement-followups-rw24 (manifest 176fdfc5) RW24-3 q3.json b01622c5 unresolved[1], "
  + "dead-with-linked-mesh.json 1ed26e41";
const weapongrpCitation = "served weapongrp.json 6ee1dfa6: 7575 handness 5 UNK_2 1, 6529 handness 4 UNK_2 1";
const skirtRouteCitation = "the armor route reads an _add cell with a mesh as linked in the RW16-3 route test; docs/parts/items/item-census.json "
  + "leaves the 6408 mesh pairing undecoded";
const weaponAttachIdModes: readonly WeaponAttachIdMode[] = ["direct-class-id", "object-id"];
const linkedWeaponMeshPackage = "SkeletalMesh LineageWeapons.";
const recipeCitation = "recipes/actors/character-animation-families.json (system/lineagewarrior.int 8d951cbc)";
const walkNameCitation = "rea-deliveries/20261231-wait-movement-rw13 (manifest af1319ef) RW13-5 walk-names.json aed2b266";
const deliveryTurnHeadingUnitsPerSecond = 20000;

type DeadLinkedMeshTick = readonly [tick: number, secondsSinceDeath: number, secondsSinceWaitClip: number | null, clip: string, frame: number,
  rate: number, sameAnimBits: number, samePoseStat: number];

interface DeadLinkedMeshCase {
  readonly linkedMesh: string | null;
  readonly weaponType: number;
  readonly deathClip: string;
  readonly waitClip: string;
  readonly ticksOfWait: number;
  readonly frozenAfterTicksOfWait: number | null;
  readonly frozenAfterSeconds: number | null;
  readonly clipWhileYawChanges: string;
  readonly clipAfterTheTurn: string;
  readonly columns: readonly string[];
  readonly ticks: readonly DeadLinkedMeshTick[];
}

interface DeadLinkedMeshDocument {
  readonly deathWaitKeys: Readonly<Record<string, { readonly frames: number }>>;
  readonly cases: Readonly<Record<string, DeadLinkedMeshCase>>;
}

interface AnimationFamiliesRecipeRow {
  readonly index: number;
  readonly values: Readonly<Record<string, string | null>>;
  readonly lines: Readonly<Record<string, number>>;
}

interface AnimationFamiliesRecipe {
  readonly weaponTypes: readonly string[];
  readonly meshTypes: readonly { readonly section: string; readonly weaponTypes: readonly AnimationFamiliesRecipeRow[] }[];
}

const deadLinkedMeshDocument = JSON.parse(pinnedMovementFollowupsRw24FixtureText("dead-with-linked-mesh.json")) as DeadLinkedMeshDocument;
const animationFamiliesRecipe = JSON.parse(readFileSync("recipes/actors/character-animation-families.json", "utf8")) as AnimationFamiliesRecipe;
const walkNameBodies = pinnedWalkNameBodies();
const caseNames = Object.keys(deadLinkedMeshDocument.cases);
const linkedMeshCaseNames = caseNames.filter(caseName => deadLinkedMeshDocument.cases[caseName]!.linkedMesh !== null);

function bodyOfClip(clip: string): string {
  const body = clip.split("_").at(-1);
  if (body === undefined) throw new Error(`${clip} names no body`);
  return body;
}

function itemIdOfCaseName(caseName: string): number {
  const itemId = /\d+/.exec(caseName)?.[0];
  if (itemId === undefined) throw new Error(`${caseName} names no item id`);
  return Number(itemId);
}

function recipeRowOf(body: string, weaponType: number): AnimationFamiliesRecipeRow {
  const row = animationFamiliesRecipe.meshTypes.find(meshType => meshType.section === body)?.weaponTypes.find(candidate => candidate.index === weaponType);
  if (row === undefined) throw new Error(`${recipeCitation} has no ${body} weapon type ${weaponType}`);
  return row;
}

function familyReference(row: AnimationFamiliesRecipeRow, family: string, exportedClip: string) {
  const reference = row.values[family], line = row.lines[family];
  if (reference === null || reference === undefined || line === undefined) throw new Error(`${recipeCitation} serves no ${family}[${row.index}]`);
  expect(reference.toLowerCase(), `${family}[${row.index}] names ${exportedClip}`).toBe(exportedClip.toLowerCase());
  return { key: `${family}[${row.index}]`, line, reference, selectionPath: "base-class-direct-getter", status: reference === exportedClip ? "exact" : "case-only",
    matchingExportedClips: [{ name: exportedClip }] };
}

function deadPawnFamiliesPackage(deadCase: DeadLinkedMeshCase) {
  const body = bodyOfClip(deadCase.waitClip), row = recipeRowOf(body, deadCase.weaponType);
  const walkNameBody = walkNameBodies.find(candidate => candidate.body === body);
  const exportedWalkClip = walkNameBody?.walkAnimName[deadCase.weaponType];
  if (exportedWalkClip === undefined) throw new Error(`${walkNameCitation} has no ${body} WalkAnimName[${deadCase.weaponType}]`);
  expect(row.values.TurnAnimName, `${body} TurnAnimName[${deadCase.weaponType}] is its WalkAnimName`).toBe(row.values.WalkAnimName);
  const references = [familyReference(row, "TurnAnimName", exportedWalkClip), familyReference(row, "WalkAnimName", exportedWalkClip),
    familyReference(row, "DeathAnimName", deadCase.deathClip), familyReference(row, "DeathWaitAnimName", deadCase.waitClip)];
  return packageWithAnimationFamilies({ schemaVersion: 1, section: body,
    weaponTypes: Object.fromEntries(animationFamiliesRecipe.weaponTypes.map((name, index) => [name, index])),
    clipResolution: { schemaVersion: 1, clipCount: references.length, referenceCount: references.length, references } });
}

async function linkedSkeletalMeshOfCase(caseName: string): Promise<PawnLinkedSkeletalMeshRead> {
  const deadCase = deadLinkedMeshDocument.cases[caseName]!;
  if (deadCase.linkedMesh === null) return noLinkedSkeletalMesh;
  const itemId = itemIdOfCaseName(caseName);
  if (!deadCase.linkedMesh.startsWith(linkedWeaponMeshPackage)) return linkedSkeletalMeshOfItem(itemId);
  const reads = await Promise.all(weaponAttachIdModes.map(async idMode =>
    (await resolveWeaponAttachRenderSlots({ [bothHandsEquipmentSlot]: itemId }, servedWeapongrpRowOfItem, idMode)).linkedSkeletalMesh));
  for (const read of reads) expect(read, `${caseName} in the CharInfo two-hand field`).toEqual(linkedSkeletalMeshOfItem(itemId));
  return reads[0]!;
}

function channelZeroOf(clip: string, rate: number, completed: boolean): PawnChannelZero {
  return { clip, rate, completed, isLoadedClip: () => true };
}

function sameAnimChannelLeftBy(row: DeadLinkedMeshTick, frameCount: number): PawnSameAnimChannel {
  const [, , , clip, frame, rate] = row;
  return sameAnimChannelLeftByLiveTick({ clip, frame, rate }, frameCount);
}

const restingYawRadians = sourceHeadingToWorldYaw(0);

function replayDeadPawn(caseName: string, linkedSkeletalMesh: PawnLinkedSkeletalMeshRead) {
  const deadCase = deadLinkedMeshDocument.cases[caseName]!;
  expect(deadCase.columns).toEqual(["tick", "seconds since the first tick after OnDie", "seconds since the wait clip started", "clip", "channel 0 frame",
    "channel 0 rate", "+0x164c & 7", "+0x16c4"]);
  const frameCount = deadLinkedMeshDocument.deathWaitKeys[deadCase.waitClip]!.frames;
  const locomotion = createPawnLocomotionAnimation({ animationRates: undefined, families: memoizedAnimationFamilyClipsOrFailure(deadPawnFamiliesPackage(deadCase)),
    weaponType: () => ({ status: "resolved", weaponType: deadCase.weaponType }), runStart: () => npcRunsFromFirstTick });
  locomotion.setLinkedSkeletalMesh(linkedSkeletalMesh);
  locomotion.die();
  const rows = deadCase.ticks, waitStart = rows.findIndex(row => row[3] === deadCase.waitClip);
  expect(rows[0]![3]).toBe(deadCase.deathClip);
  expect(rows.slice(waitStart).every(row => row[3] === deadCase.waitClip && row[2] !== null)).toBe(true);
  expect(rows.length - waitStart).toBe(deadCase.ticksOfWait);
  expect(locomotion.tickStationary({ deltaSeconds: rows[1]![1] - rows[0]![1], yawRadians: restingYawRadians, channel: { ...channelZeroOf(deadCase.deathClip, 0, false), clip: null } }))
    .toMatchObject({ kind: "play-once", clip: deadCase.deathClip });
  const frozenTicks: number[] = [];
  for (let index = 1; index < rows.length; index += 1) {
    const previous = rows[index - 1]!, row = rows[index]!;
    expect(row[0], "consecutive ticks").toBe(previous[0] + 1);
    const outcome = locomotion.checkSameAnim(sameAnimChannelLeftBy(previous, frameCount), idleMeleeAttackAction);
    expect(locomotion.inspection().sameAnim, `${caseName} tick ${row[0]}`).toEqual({ samePoseStat: row[7], sameAnim: (row[6] & 2) === 2 });
    const freezes = previous[5] !== 0 && row[5] === 0;
    expect(outcome.kind === "freeze", `${caseName} tick ${row[0]} FreezeAnimAt`).toBe(freezes);
    if (outcome.kind === "freeze") { frozenTicks.push(index); expect(outcome.position).toBe(row[4]); }
    const deathEnds = index === waitStart;
    const request = locomotion.tickStationary({ deltaSeconds: row[1] - previous[1], yawRadians: restingYawRadians,
      channel: channelZeroOf(deathEnds ? deadCase.deathClip : row[3], row[5], deathEnds) });
    if (deathEnds) expect(request, `${caseName} tick ${row[0]} DeathWait`).toMatchObject({ clip: deadCase.waitClip });
    else expect(request.kind, `${caseName} tick ${row[0]} keeps the clip`).not.toMatch(/^play/);
  }
  return { deadCase, locomotion, rows, waitStart, frozenTicks, frameCount };
}

function turnTheCorpse(replay: ReturnType<typeof replayDeadPawn>) {
  const { deadCase, locomotion, rows, frameCount } = replay, last = rows.at(-1)!;
  const deltaSeconds = last[1] - rows.at(-2)![1];
  const turnedYawRadians = sourceHeadingToWorldYaw(deliveryTurnHeadingUnitsPerSecond * deltaSeconds);
  locomotion.checkSameAnim(sameAnimChannelLeftBy(last, frameCount), idleMeleeAttackAction);
  const whileTurning = locomotion.tickStationary({ deltaSeconds, yawRadians: turnedYawRadians, channel: channelZeroOf(last[3], last[5], false) });
  const clipWhileTurning = whileTurning.kind === "play" ? whileTurning.clip : last[3];
  locomotion.checkSameAnim(whileTurning.kind === "play" ? { clip: clipWhileTurning, position: 0, channelRate: whileTurning.pacing.rate, frameCount, animating: true }
    : sameAnimChannelLeftBy(last, frameCount), idleMeleeAttackAction);
  const afterTheTurn = locomotion.tickStationary({ deltaSeconds, yawRadians: turnedYawRadians, channel: channelZeroOf(clipWhileTurning, last[5], false) });
  return { clipWhileTurning, clipAfterTheTurn: afterTheTurn.kind === "play" ? afterTheTurn.clip : clipWhileTurning };
}

describe(`CheckSameAnim on a dead player with and without a linked skeletal mesh (${rw24Citation}; ${weapongrpCitation}; ${skirtRouteCitation}; `
  + `${recipeCitation}; ${walkNameCitation})`, () => {
  it("RW24-3: the fixture holds the sword control and the bow 7575, fishing rod 6529 and skirt 6408 linked meshes", () => {
    expect(caseNames).toEqual(["sword", "bow 7575", "fishing rod 6529", "skirt 6408 on FFighter"]);
    expect(linkedMeshCaseNames.map(itemIdOfCaseName)).toEqual([7575, 6529, 6408]);
  });

  it("RW24-3: the sword control on DeathWait counts SamePoseStat to 2 and freezes at frame 1, 0.21 s and 31 ticks into the wait clip", () => {
    const { deadCase, rows, waitStart, frozenTicks, locomotion } = replayDeadPawn("sword", noLinkedSkeletalMesh);
    expect(frozenTicks).toHaveLength(1);
    const frozen = rows[frozenTicks[0]!]!;
    expect([frozen[0] - rows[waitStart]![0], frozen[2]]).toEqual([deadCase.frozenAfterTicksOfWait, deadCase.frozenAfterSeconds]);
    expect([frozen[4], frozen[5], frozen[6], frozen[7]]).toEqual([1, 0, 2, 2]);
    expect(rows.slice(frozenTicks[0]!).every(row => row[4] === 1 && row[5] === 0)).toBe(true);
    expect(locomotion.inspection().sameAnim).toEqual({ samePoseStat: 2, sameAnim: true });
  });

  it.each(linkedMeshCaseNames)("RW24-3: %s never freezes DeathWait: +0x164c and +0x16c4 stay 0 and the clip keeps rate 15 in every tick", async caseName => {
    const { deadCase, rows, waitStart, frozenTicks, locomotion } = replayDeadPawn(caseName, await linkedSkeletalMeshOfCase(caseName));
    expect([deadCase.frozenAfterTicksOfWait, deadCase.frozenAfterSeconds]).toEqual([null, null]);
    expect(frozenTicks).toEqual([]);
    expect(rows.every(row => row[6] === 0 && row[7] === 0)).toBe(true);
    expect(rows.slice(waitStart).every(row => row[5] === 15)).toBe(true);
    expect(locomotion.inspection()).toMatchObject({ sameAnim: { samePoseStat: 0, sameAnim: false },
      linkedSkeletalMesh: { status: "linked", itemIds: [itemIdOfCaseName(caseName)] } });
    const namedGaps = locomotion.inspection().namedGaps, gapNames = namedGaps.map(gap => gap.name);
    expect(gapNames).not.toContain("pawn-same-anim-linked-mesh-instance-class-unverified");
    expect(namedGaps.find(gap => gap.name === "pawn-same-anim-linked-mesh-other-items-uncaptured")?.detail)
      .toContain("RW24-3 q3.json b01622c5 unresolved[0] and unresolved[1], dead-with-linked-mesh.json 1ed26e41");
  });

  it.each(caseNames)("RW24-3: %s turned dead plays the recorded clip while the yaw changes and the recorded clip after the turn", async caseName => {
    const replay = replayDeadPawn(caseName, await linkedSkeletalMeshOfCase(caseName));
    expect(turnTheCorpse(replay)).toEqual({ clipWhileTurning: replay.deadCase.clipWhileYawChanges, clipAfterTheTurn: replay.deadCase.clipAfterTheTurn });
  });
});
