import { expect, type Page } from "@playwright/test";
import { greaterMusverenId, openNativeWorld } from "./sandboxCastPicker";

const servedHandnessOneWeapon = { slot: "body-part:7", itemId: 7826 } as const;
export const initActorObject = "lineageeffect.s_u002_a";
export const shotActorObject = "lineageeffect.p_u004_a";

export async function equipServedHandnessOneWeapon(page: Page): Promise<void> {
  await page.evaluate(weapon => window.__nativeSlice!.dispatch({ type: "equip-item", ...weapon }), servedHandnessOneWeapon);
}

export async function openNativeWorldWithServedWeapon(page: Page): Promise<string[]> {
  const pageErrors = await openNativeWorld(page);
  await equipServedHandnessOneWeapon(page);
  expect(await page.evaluate(id => window.__nativeSlice!.snapshot().entities.some(entity => entity.id === id), greaterMusverenId)).toBe(true);
  return pageErrors;
}

export const powerStrikeAtGreaterMusveren = { type: "cast-skill", skillId: 3, level: 1, targetId: greaterMusverenId } as const;

export async function castPowerStrikeAtGreaterMusveren(page: Page): Promise<void> {
  await page.evaluate(command => window.__nativeSlice!.dispatch(command), powerStrikeAtGreaterMusveren);
}

export async function waitForServedWeaponUnderHandAnchor(page: Page, timeout: number): Promise<void> {
  await expect.poll(() => page.evaluate(slot => {
    const attachment = window.__nativeSlice!.snapshot().entities.find(entity => entity.id === "local-player")?.attachments.find(candidate => candidate.id === slot);
    return attachment ? { status: attachment.status, meshes: attachment.attachedMeshNames.length > 0 } : null;
  }, servedHandnessOneWeapon.slot), { timeout }).toEqual({ status: "ready", meshes: true });
}
