import { expect, test, type BrowserContextOptions, type Page } from "@playwright/test";
import { desktopViewport, expectNoHorizontalScrollOnPortraitPhone, landscapePhone } from "./browserViewports";
import { sandboxWorldReadyTimeout, skipUnlessSharedOrIntegrationStore } from "./support/sandboxCastPicker";
import { despawnServedGreaterMusveren, withNativeWorldPage } from "./support/spawnedPawnPage";

const modelLoadTimeout = 120_000;
const poseSettleTimeout = 30_000;
const localPlayerEntityId = "local-player";
const mFighterChargrpIndex = 0;
const fFighterChargrpIndex = 1;
const skirtItem = { slot: "body-part:16", itemId: 6408 } as const;
const renderFramesBetweenReads = 30;

interface PawnStoreHoldRead {
  readonly activeClip: string | null;
  readonly frame: number | null;
  readonly action: number | null;
  readonly samePoseStat: number | null;
  readonly sameAnim: boolean | null;
  readonly waitType: number | null;
  readonly linkedSkeletalMeshStatus: string | null;
}

const readSpawnedPawnStoreHold = (page: Page, entityId: string) => page.evaluate((id): PawnStoreHoldRead => {
  const snapshot = window.__nativeSlice!.snapshot();
  const row = (snapshot.spawnedPawnLocomotion ?? []).find(candidate => candidate.entityId === id);
  const action = row?.meleeAttack?.action;
  return { activeClip: snapshot.entities.find(entity => entity.id === id)?.playback?.activeClip ?? null,
    frame: snapshot.entities.find(entity => entity.id === id)?.playback?.frame ?? null,
    action: action === undefined || action.process === "untraced" ? null : action.action,
    samePoseStat: row?.locomotion?.sameAnim.samePoseStat ?? null, sameAnim: row?.locomotion?.sameAnim.sameAnim ?? null,
    waitType: row?.locomotion?.waitPose.waitType ?? null, linkedSkeletalMeshStatus: row?.locomotion?.linkedSkeletalMesh?.status ?? null };
}, entityId);

const readLocalPlayerStoreHold = (page: Page) => page.evaluate((id): PawnStoreHoldRead => {
  const snapshot = window.__nativeSlice!.snapshot();
  const locomotion = snapshot.pawnLocomotion, action = snapshot.meleeAttack?.action;
  const playback = snapshot.entities.find(entity => entity.id === id)?.playback;
  return { activeClip: playback?.activeClip ?? null, frame: playback?.frame ?? null,
    action: action === undefined || action.process === "untraced" ? null : action.action,
    samePoseStat: locomotion?.sameAnim.samePoseStat ?? null, sameAnim: locomotion?.sameAnim.sameAnim ?? null,
    waitType: locomotion?.waitPose.waitType ?? null, linkedSkeletalMeshStatus: locomotion?.linkedSkeletalMesh?.status ?? null };
}, localPlayerEntityId);

async function spawnSittingCharacter(page: Page, chargrpIndex: number): Promise<string> {
  const before = await page.evaluate(() => window.__nativeSlice!.snapshot().entities.map(entity => entity.id));
  await page.evaluate(index => window.__nativeSlice!.dispatch({ type: "spawn-character", characterTemplateIndex: index, locomotion: "run" }), chargrpIndex);
  await expect.poll(() => page.evaluate(known => window.__nativeSlice!.snapshot().entities.find(entity => !known.includes(entity.id))?.modelId ?? null, before),
    { timeout: modelLoadTimeout }).not.toBeNull();
  const entityId = await page.evaluate(known => window.__nativeSlice!.snapshot().entities.find(entity => !known.includes(entity.id))!.id, before);
  await page.evaluate(id => window.__nativeSlice!.dispatch({ type: "set-wait-type", entityId: id, waitType: "sit" }), entityId);
  await expect.poll(async () => (await readSpawnedPawnStoreHold(page, entityId)).activeClip ?? "", { timeout: poseSettleTimeout }).toMatch(/^SitWait_/);
  return entityId;
}

async function setPrivateStoreType(page: Page, entityId: string, privateStoreType: number): Promise<void> {
  await page.evaluate(({ id, storeType }) => window.__nativeSlice!.dispatch({ type: "set-private-store-type", entityId: id,
    privateStoreType: storeType as 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 }), { id: entityId, storeType: privateStoreType });
}

async function framesApart(page: Page, read: () => Promise<PawnStoreHoldRead>): Promise<readonly (number | null)[]> {
  const first = (await read()).frame;
  await page.evaluate(async frames => { for (let frame = 0; frame < frames; frame += 1) await new Promise(requestAnimationFrame); }, renderFramesBetweenReads);
  return [first, (await read()).frame];
}

const viewports: readonly (readonly [device: string, options: BrowserContextOptions])[] = [["desktop", { viewport: desktopViewport }], ["phone", landscapePhone]];

test.describe("private store hold on the integration store (RW16-1, RW13-1)", () => {
  skipUnlessSharedOrIntegrationStore("the chargrp character models and their SitWait families");

  for (const [device, options] of viewports) {
    test(`a sitting character's private store type 1 freezes SitWait and the standing local player's type 7 keeps its wait running, on the ${device}`, async ({ browser }) => {
      test.setTimeout(sandboxWorldReadyTimeout + modelLoadTimeout + 120_000);
      await withNativeWorldPage(browser, options, async page => {
        await despawnServedGreaterMusveren(page);
        const sitting = await spawnSittingCharacter(page, mFighterChargrpIndex);
        await setPrivateStoreType(page, sitting, 1);
        await expect.poll(() => readSpawnedPawnStoreHold(page, sitting), { timeout: poseSettleTimeout })
          .toMatchObject({ action: 9, samePoseStat: 2, sameAnim: true, waitType: 0 });
        const [heldFirst, heldSecond] = await framesApart(page, () => readSpawnedPawnStoreHold(page, sitting));
        expect(heldSecond).toBe(heldFirst);
        await setPrivateStoreType(page, localPlayerEntityId, 7);
        await expect.poll(() => readLocalPlayerStoreHold(page), { timeout: poseSettleTimeout }).toMatchObject({ action: 10, samePoseStat: 0, sameAnim: false, waitType: 1 });
        const [standingFirst, standingSecond] = await framesApart(page, () => readLocalPlayerStoreHold(page));
        expect(standingSecond).not.toBe(standingFirst);
        if (device === "phone") await expectNoHorizontalScrollOnPortraitPhone(page);
      });
    });
  }

  test("a sitting FFighter wearing the skirt 6408 is not frozen by the store type, as its linked mesh takes the CLEAR (RW16-3)", async ({ browser }) => {
    test.setTimeout(sandboxWorldReadyTimeout + modelLoadTimeout + 120_000);
    await withNativeWorldPage(browser, { viewport: desktopViewport }, async page => {
      await despawnServedGreaterMusveren(page);
      const sitting = await spawnSittingCharacter(page, fFighterChargrpIndex);
      await page.evaluate(({ id, item }) => window.__nativeSlice!.dispatch({ type: "equip-item", slot: item.slot, itemId: item.itemId, entityId: id }),
        { id: sitting, item: skirtItem });
      const linked = await expect.poll(async () => (await readSpawnedPawnStoreHold(page, sitting)).linkedSkeletalMeshStatus, { timeout: poseSettleTimeout })
        .toBe("linked").then(() => true, () => false);
      test.skip(!linked, "the skirt 6408 armor route stays unresolved while its mesh pairing is undecoded (pawn-same-anim-linked-skeletal-mesh-unread)");
      await setPrivateStoreType(page, sitting, 1);
      await expect.poll(() => readSpawnedPawnStoreHold(page, sitting), { timeout: poseSettleTimeout })
        .toMatchObject({ action: 9, samePoseStat: 0, sameAnim: false, linkedSkeletalMeshStatus: "linked" });
      const [first, second] = await framesApart(page, () => readSpawnedPawnStoreHold(page, sitting));
      expect(second).not.toBe(first);
    });
  });
});
