import { expect, type Page } from "@playwright/test";
import { bindPoseActiveClip } from "../../../src/animation/bindPoseActiveClip";
import { npcAnimationFamiliesUnservedGap } from "../../../src/assets/native/npcAnimationFamilyGapNames";
import { expectedSelectionOfKey, familyKey, servesAnimationFamilyClips, type ServedNpcProfile } from "./servedNpcFamilyKeys";

export type ObservedSelection = "standingWait" | "walk" | "run" | "waitTypeTransition" | "playWaiting";

export type DecidedSelection = Exclude<ObservedSelection, "playWaiting">;

export const npcLocomotionRow = (page: Page, entityId: string) => page.evaluate(id =>
  (window.__nativeSlice!.snapshot().spawnedPawnLocomotion ?? []).find(row => row.entityId === id) ?? null, entityId);

const presentedActiveClip = (page: Page, entityId: string) => page.evaluate(id =>
  window.__nativeSlice!.snapshot().entities.find(entity => entity.id === id)?.playback?.activeClip ?? null, entityId);

const npcNamedGapNames = async (page: Page, entityId: string) => (await npcLocomotionRow(page, entityId))?.namedGaps.map(gap => gap.name) ?? [];

export async function expectKeySelection(page: Page, entityId: string, profile: ServedNpcProfile, key: string,
  playedSelection: ObservedSelection, decidedSelection: DecidedSelection, timeout: number): Promise<void> {
  const expected = expectedSelectionOfKey(profile, key);
  if (expected.kind === "play") {
    await expect.poll(async () => (await npcLocomotionRow(page, entityId))?.locomotion?.lastPlayed[playedSelection] ?? null, { timeout })
      .toEqual({ key, clip: expected.clip });
    return;
  }
  const decision = async () => (await npcLocomotionRow(page, entityId))?.locomotion?.[decidedSelection] ?? null;
  if (expected.kind === "keep-current") {
    await expect.poll(decision, { timeout }).toEqual({ status: "keep-current", key, cause: "none-name" });
    return;
  }
  await expect.poll(async () => {
    const choice = await decision();
    return choice?.status === "gap" && choice.reason.endsWith(expected.reasonSuffix);
  }, { timeout }).toBe(true);
}

async function resolvedWeaponTypeOfNpc(page: Page, entityId: string, timeout: number): Promise<number> {
  await expect.poll(async () => (await npcLocomotionRow(page, entityId))?.weaponType?.status ?? null, { timeout }).toBe("resolved");
  const weaponType = (await npcLocomotionRow(page, entityId))?.weaponType;
  if (weaponType?.status !== "resolved") throw new Error(`${entityId} has no resolved CurWeaponType: ${JSON.stringify(weaponType)}`);
  return weaponType.weaponType;
}

async function expectBindPoseUnderUnservedFamilies(page: Page, entityId: string, timeout: number): Promise<void> {
  await expect.poll(() => presentedActiveClip(page, entityId), { timeout }).toBe(bindPoseActiveClip);
  expect(await npcNamedGapNames(page, entityId)).toContain(npcAnimationFamiliesUnservedGap);
}

async function expectPresentedClipOfWaitingKey(page: Page, entityId: string, profile: ServedNpcProfile, key: string, timeout: number): Promise<void> {
  const waiting = expectedSelectionOfKey(profile, key);
  if (waiting.kind === "play") await expect.poll(() => presentedActiveClip(page, entityId), { timeout }).toBe(waiting.clip);
  expect(await npcNamedGapNames(page, entityId)).not.toContain(npcAnimationFamiliesUnservedGap);
}

export async function expectNpcStandingWaitOnServedFamilies(page: Page, entityId: string, profile: ServedNpcProfile, timeout: number): Promise<void> {
  if (!servesAnimationFamilyClips(profile)) return expectBindPoseUnderUnservedFamilies(page, entityId, timeout);
  const waitKey = familyKey("WaitAnimName", await resolvedWeaponTypeOfNpc(page, entityId, timeout));
  await expectKeySelection(page, entityId, profile, waitKey, "standingWait", "standingWait", timeout);
  await expectPresentedClipOfWaitingKey(page, entityId, profile, waitKey, timeout);
}

export async function expectNpcDeathOnServedFamilies(page: Page, entityId: string, profile: ServedNpcProfile, timeout: number): Promise<void> {
  if (!servesAnimationFamilyClips(profile)) return expectBindPoseUnderUnservedFamilies(page, entityId, timeout);
  const weaponType = await resolvedWeaponTypeOfNpc(page, entityId, timeout);
  await expectKeySelection(page, entityId, profile, familyKey("DeathAnimName", weaponType), "waitTypeTransition", "waitTypeTransition", timeout);
  const deathWaitKey = familyKey("DeathWaitAnimName", weaponType);
  await expectKeySelection(page, entityId, profile, deathWaitKey, "playWaiting", "standingWait", timeout);
  await expectPresentedClipOfWaitingKey(page, entityId, profile, deathWaitKey, timeout);
}

export async function expectNpcReviveOnServedFamilies(page: Page, entityId: string, profile: ServedNpcProfile, timeout: number): Promise<void> {
  if (!servesAnimationFamilyClips(profile)) return expectBindPoseUnderUnservedFamilies(page, entityId, timeout);
  const weaponType = await resolvedWeaponTypeOfNpc(page, entityId, timeout);
  await expectKeySelection(page, entityId, profile, familyKey("DeathStandAnimName", weaponType), "waitTypeTransition", "waitTypeTransition", timeout);
}
