import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { desktopViewport, landscapePhone } from "./browserViewports";
import { sandboxWorldReadyTimeout } from "./support/sandboxCastPicker";
import { sandboxStartRoute } from "./nativeSandboxRoute";

const evidenceDirectory = resolve("artifacts/item-evidence");
const localPlayerId = "local-player";
const attachSettleTimeout = 90_000;
const servedMFighterRootScale = 1.03;
const capturedSword = { slot: "body-part:7", itemId: 7826 } as const;
const servedTwoHandedSword = { slot: "body-part:14", itemId: 124 } as const;
const capturedBow = { slot: "body-part:14", itemId: 13 } as const;
const capturedShield = { slot: "body-part:8", itemId: 20 } as const;
const servedLegArmor = { slot: "body-part:11", itemId: 1103 } as const;
type EquippedItem = { readonly slot: `body-part:${number}`; readonly itemId: number | null };

async function openWorld(page: Page): Promise<string[]> {
  const pageErrors: string[] = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  await page.goto(sandboxStartRoute);
  await expect(page.locator('body[data-world-state="ready"]')).toHaveCount(1, { timeout: sandboxWorldReadyTimeout });
  return pageErrors;
}

const equipLocalPlayerItems = (page: Page, items: readonly EquippedItem[]) =>
  page.evaluate(equipped => { for (const item of equipped) window.__nativeSlice!.dispatch({ type: "equip-item", ...item }); }, items);

const localPlayer = (page: Page) => page.evaluate(id => {
  const entity = window.__nativeSlice!.snapshot().entities.find(candidate => candidate.id === id);
  if (!entity) throw new Error(`${id} is not in the snapshot`);
  return entity;
}, localPlayerId);

const servedRightHandBone = (page: Page) => page.evaluate(() => {
  const classDefaults = window.__nativeSlice!.snapshot().playerProfile?.sourceEvidence.actorClassDefaults;
  const bone = typeof classDefaults === "object" && classDefaults !== null ? (classDefaults as Record<string, unknown>).RightHandBone : undefined;
  if (typeof bone !== "string" || !bone) throw new Error("The served player profile has no actorClassDefaults RightHandBone.");
  return bone;
});

const firstRowLength = (matrix: readonly number[] | null) => matrix === null ? null : Math.hypot(matrix[0]!, matrix[1]!, matrix[2]!);

async function weaponAttachOf(page: Page, slot: string) {
  return (await localPlayer(page)).attachments.find(attachment => attachment.id === slot) ?? null;
}

test.describe("local player weapon attach on slot 10 on the served store", () => {
  test.beforeAll(() => { mkdirSync(evidenceDirectory, { recursive: true }); });

  test.describe("at 1440 x 900", () => {
    test.use({ viewport: desktopViewport });

    test("hangs sword 7826 under the served RightHandBone on slot 10 at world scale 1.0 inside the 1.03 MFighter root and reports it in the sheet", async ({ page }) => {
      test.setTimeout(sandboxWorldReadyTimeout + attachSettleTimeout * 2);
      const pageErrors = await openWorld(page);
      const rightHandBone = await servedRightHandBone(page);
      await equipLocalPlayerItems(page, [capturedSword]);
      await expect.poll(async () => (await weaponAttachOf(page, capturedSword.slot))?.status ?? null, { timeout: attachSettleTimeout }).toBe("ready");
      const attachment = (await weaponAttachOf(page, capturedSword.slot))!;
      expect(attachment.boneName).toBe(rightHandBone);
      expect(attachment.attachedMeshNames.length).toBeGreaterThan(0);
      expect(attachment.weaponAttach).toMatchObject({ slot: 10, field: "right-hand", itemId: 7826, handness: 1, boneProperty: "RightHandBone",
        boneName: rightHandBone, scale: { value: 1, collisionRadius: 9, collisionHeight: 23 },
        matrix: { originCorrection: { status: "applied", meshOrigin: [0, 0, 0] } } });
      expect(attachment.weaponAttach?.namedGaps).toEqual(expect.arrayContaining(["pawn-attach-scale-override-unserved", "user-info-object-id-path-not-run-live",
        "weapon-attach-matrix-emulator-only"]));
      expect(attachment.weaponAttach?.namedGaps).not.toEqual(expect.arrayContaining([expect.stringMatching(/^orthorotation-|^weapon-attach-unit-x-/)]));
      expect(firstRowLength(attachment.anchorWorldMatrix)).toBeCloseTo(1, 4);
      expect(firstRowLength(attachment.linkedJointWorldMatrix)).toBeCloseTo(servedMFighterRootScale, 4);
      expect((await localPlayer(page)).missingAssetDiagnostic).toBeNull();
      await page.getByTestId("dev-sheet-toggle").click();
      await page.getByTestId("dev-tab-character").click();
      await expect(page.getByTestId("native-weapon-attach")).toContainText(`slot 10 · ${rightHandBone} · scale 1`);
      await page.screenshot({ path: resolve(evidenceDirectory, "weapon-attach-7826-1440x900.png") });
      expect(pageErrors).toEqual([]);
    });

    test("routes two-handed sword 124 through the both-hands field to slot 10", async ({ page }) => {
      test.setTimeout(sandboxWorldReadyTimeout + attachSettleTimeout);
      const pageErrors = await openWorld(page);
      await equipLocalPlayerItems(page, [servedTwoHandedSword]);
      await expect.poll(async () => (await weaponAttachOf(page, servedTwoHandedSword.slot))?.weaponAttach ?? null, { timeout: attachSettleTimeout })
        .toMatchObject({ slot: 10, field: "both-hands", itemId: 124, handness: 2, scale: { value: 1 } });
      expect(pageErrors).toEqual([]);
    });

    test("names the bow, shield and armor gaps and hangs no mesh for them", async ({ page }) => {
      test.setTimeout(sandboxWorldReadyTimeout + attachSettleTimeout * 2);
      const pageErrors = await openWorld(page);
      await equipLocalPlayerItems(page, [capturedBow, capturedShield, servedLegArmor]);
      const namedGaps = ["item:13 gap: weapon-attach-bow-slot-11-unported:13", "item:20 gap: weapon-attach-shield-left-arm-route-unported:20",
        "item:1103 gap: equipment-slot-meaning-undecoded:11"];
      await expect.poll(async () => {
        const diagnostic = (await localPlayer(page)).missingAssetDiagnostic ?? "";
        return namedGaps.filter(gap => !diagnostic.includes(gap));
      }, { timeout: attachSettleTimeout }).toEqual([]);
      expect((await localPlayer(page)).attachments.filter(attachment => attachment.id.startsWith("body-part:"))).toEqual([]);
      expect(pageErrors).toEqual([]);
    });
  });

  test.describe("at 932 x 430 landscape", () => {
    test.use(landscapePhone);

    test("hangs sword 7826 on slot 10 on the landscape phone", async ({ page }) => {
      test.setTimeout(sandboxWorldReadyTimeout + attachSettleTimeout);
      const pageErrors = await openWorld(page);
      await equipLocalPlayerItems(page, [capturedSword]);
      await expect.poll(async () => (await weaponAttachOf(page, capturedSword.slot))?.weaponAttach?.slot ?? null, { timeout: attachSettleTimeout }).toBe(10);
      await page.screenshot({ path: resolve(evidenceDirectory, "weapon-attach-7826-932x430.png") });
      expect(pageErrors).toEqual([]);
    });
  });
});
