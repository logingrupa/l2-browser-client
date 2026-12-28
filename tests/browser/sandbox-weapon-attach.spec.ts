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
const servedLeftHandOneHander = { slot: "body-part:8", itemId: 5802 } as const;
const servedLegArmor = { slot: "body-part:11", itemId: 1103 } as const;
const servedLegArmorRenderSlot = 1;
const playerMeshTypesFFighterCollision = { collisionRadius: 8, collisionHeight: 23.5 } as const;
const plan14FFighterAttachScale = "0.95300";
const collisionScaleReference = 207;
const ffighterClassName = "LineageWarrior.FFighter";
type EquippedItem = { readonly slot: `body-part:${number}`; readonly itemId: number | null };
type BoneProperty = "RightHandBone" | "LeftHandBone" | "RightArmBone" | "LeftArmBone";

const renderSlotAttachmentId = (slot: number) => `render-slot:${slot}`;

async function openWorld(page: Page): Promise<string[]> {
  const pageErrors: string[] = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  await page.goto(sandboxStartRoute);
  await expect(page.locator('body[data-world-state="ready"]')).toHaveCount(1, { timeout: sandboxWorldReadyTimeout });
  return pageErrors;
}

const equipItems = (page: Page, items: readonly EquippedItem[], entityId?: string) =>
  page.evaluate(({ equipped, entityId }) => {
    for (const item of equipped) window.__nativeSlice!.dispatch({ type: "equip-item", ...item, ...entityId ? { entityId } : {} });
  }, { equipped: items, entityId });

const entityOf = (page: Page, id: string) => page.evaluate(entityId => {
  const entity = window.__nativeSlice!.snapshot().entities.find(candidate => candidate.id === entityId);
  if (!entity) throw new Error(`${entityId} is not in the snapshot`);
  return entity;
}, id);

function classDefaultBoneOf(actorClassDefaults: unknown, boneProperty: BoneProperty): string | null {
  const bone = typeof actorClassDefaults === "object" && actorClassDefaults !== null ? (actorClassDefaults as Record<string, unknown>)[boneProperty] : undefined;
  return typeof bone === "string" && bone ? bone : null;
}

const servedClassDefaultBone = async (page: Page, boneProperty: BoneProperty) => classDefaultBoneOf(
  await page.evaluate(() => window.__nativeSlice!.snapshot().playerProfile?.sourceEvidence.actorClassDefaults), boneProperty);

async function requiredServedBone(page: Page, boneProperty: BoneProperty): Promise<string> {
  const bone = await servedClassDefaultBone(page, boneProperty);
  if (bone === null) throw new Error(`The served player profile has no actorClassDefaults ${boneProperty}.`);
  return bone;
}

const servedFFighterProfile = (page: Page) => page.evaluate(className => {
  const profile = window.__nativeSlice!.snapshot().servedPlayerProfiles?.find(candidate => candidate.name === className && candidate.chargrpIndex !== undefined);
  if (!profile) throw new Error(`The served player profiles hold no ${className} with a chargrp index.`);
  return { chargrpIndex: profile.chargrpIndex!, collisionRadius: profile.collisionRadius, collisionHeight: profile.collisionHeight,
    actorClassDefaults: profile.sourceEvidence.actorClassDefaults };
}, ffighterClassName);

async function spawnCharacter(page: Page, chargrpIndex: number): Promise<string> {
  const entityIdPrefix = `character-${chargrpIndex}-`;
  await page.evaluate(index => window.__nativeSlice!.dispatch({ type: "spawn-character", characterTemplateIndex: index }), chargrpIndex);
  await expect.poll(async () => page.evaluate(prefix => window.__nativeSlice!.snapshot().entities
    .some(entity => entity.id.startsWith(prefix) && entity.hasNativeModel), entityIdPrefix), { timeout: attachSettleTimeout }).toBe(true);
  return page.evaluate(prefix => window.__nativeSlice!.snapshot().entities.find(entity => entity.id.startsWith(prefix))!.id, entityIdPrefix);
}

function attachScaleOf(collisionRadius: number, collisionHeight: number): number {
  return Math.fround(Math.fround(Math.sqrt(Math.fround(collisionRadius) * Math.fround(collisionHeight))) / Math.fround(Math.sqrt(collisionScaleReference)));
}

const firstRowLength = (matrix: readonly number[] | null) => matrix === null ? null : Math.hypot(matrix[0]!, matrix[1]!, matrix[2]!);

async function renderSlotAttachment(page: Page, slot: number, entityId = localPlayerId) {
  return (await entityOf(page, entityId)).attachments.find(attachment => attachment.id === renderSlotAttachmentId(slot)) ?? null;
}

async function expectDiagnosticGaps(page: Page, gaps: readonly string[], entityId = localPlayerId): Promise<void> {
  await expect.poll(async () => {
    const diagnostic = (await entityOf(page, entityId)).missingAssetDiagnostic ?? "";
    return gaps.filter(gap => !diagnostic.includes(gap));
  }, { timeout: attachSettleTimeout }).toEqual([]);
}

async function expectRenderSlotUnderBone(page: Page, slot: number, boneName: string, entityId = localPlayerId): Promise<void> {
  await expect.poll(async () => {
    const attachment = await renderSlotAttachment(page, slot, entityId);
    return attachment ? { status: attachment.status, boneName: attachment.boneName, slot: attachment.weaponAttach?.slot ?? null } : null;
  }, { timeout: attachSettleTimeout }).toEqual({ status: "ready", boneName, slot });
}

test.describe("weapon attach render slots 10..13 on the served store", () => {
  test.beforeAll(() => { mkdirSync(evidenceDirectory, { recursive: true }); });

  test.describe("at 1440 x 900", () => {
    test.use({ viewport: desktopViewport });

    test("hangs sword 7826 under the served RightHandBone on slot 10 at world scale 1.0 inside the 1.03 MFighter root and reports it in the sheet", async ({ page }) => {
      test.setTimeout(sandboxWorldReadyTimeout + attachSettleTimeout * 2);
      const pageErrors = await openWorld(page);
      const rightHandBone = await requiredServedBone(page, "RightHandBone");
      await equipItems(page, [capturedSword]);
      await expect.poll(async () => (await renderSlotAttachment(page, 10))?.status ?? null, { timeout: attachSettleTimeout }).toBe("ready");
      const attachment = (await renderSlotAttachment(page, 10))!;
      expect(attachment.boneName).toBe(rightHandBone);
      expect(attachment.attachedMeshNames.length).toBeGreaterThan(0);
      expect(attachment.weaponAttach).toMatchObject({ slot: 10, idMode: "object-id", field: "right-hand", itemId: 7826, handness: 1,
        boneProperty: "RightHandBone", boneName: rightHandBone, meshElement: 0, scale: { value: 1, collisionRadius: 9, collisionHeight: 23 },
        matrix: { originCorrection: { status: "applied", meshOrigin: [0, 0, 0] } } });
      expect(attachment.weaponAttach?.namedGaps).toEqual(expect.arrayContaining(["pawn-attach-scale-override-unserved",
        "weapon-hide-right-hand-throw-unported", "weapon-slot-skin-last-texture-unported", "pawn-collision-size-source-untraced",
        "weapon-attach-live-offline-viewer-fixture-packets"]));
      expect(attachment.weaponAttach?.namedGaps).not.toEqual(expect.arrayContaining(["user-info-object-id-path-not-run-live", "pawn-weapon-render-mask-unserved",
        "weapon-attach-matrix-emulator-only", "weapon-mesh-texture-pairing-undecoded"]));
      expect(attachment.weaponAttach?.namedGaps).not.toEqual(expect.arrayContaining([expect.stringMatching(/^orthorotation-|^weapon-attach-unit-x-/)]));
      expect(firstRowLength(attachment.anchorWorldMatrix)).toBeCloseTo(1, 4);
      expect(firstRowLength(attachment.linkedJointWorldMatrix)).toBeCloseTo(servedMFighterRootScale, 4);
      expect((await entityOf(page, localPlayerId)).missingAssetDiagnostic).toBeNull();
      await page.getByTestId("dev-sheet-toggle").click();
      await page.getByTestId("dev-tab-character").click();
      await expect(page.getByTestId("native-weapon-attach")).toContainText(`slot 10 · ${rightHandBone} · scale 1`);
      await expect(page.getByTestId("native-weapon-attach")).toContainText("slot 13 · empty");
      await page.screenshot({ path: resolve(evidenceDirectory, "weapon-attach-7826-1440x900.png") });
      expect(pageErrors).toEqual([]);
    });

    test("routes two-handed sword 124 through the both-hands field to slot 10", async ({ page }) => {
      test.setTimeout(sandboxWorldReadyTimeout + attachSettleTimeout);
      const pageErrors = await openWorld(page);
      await equipItems(page, [servedTwoHandedSword]);
      await expect.poll(async () => (await renderSlotAttachment(page, 10))?.weaponAttach ?? null, { timeout: attachSettleTimeout })
        .toMatchObject({ slot: 10, field: "both-hands", itemId: 124, handness: 2, scale: { value: 1 } });
      expect(pageErrors).toEqual([]);
    });

    test("names the unserved left bones for bow 13, the (8,1) one-hander 5802 and shield 20, settles leg armor 1103 on armor slot 1, and hangs no weapon mesh", async ({ page }) => {
      test.setTimeout(sandboxWorldReadyTimeout + attachSettleTimeout * 4);
      const pageErrors = await openWorld(page);
      test.skip(await servedClassDefaultBone(page, "LeftHandBone") !== null || await servedClassDefaultBone(page, "LeftArmBone") !== null,
        "the served profile already carries the left bones (after A1)");
      await equipItems(page, [capturedBow, servedLegArmor]);
      await expectDiagnosticGaps(page, ["slot 11 item:13 gap: actor-default-unresolved:LeftHandBone"]);
      await expect.poll(async () => (await entityOf(page, localPlayerId)).armorRenderSlots.find(slot => slot.slot === servedLegArmorRenderSlot)
        ?.status ?? null, { timeout: attachSettleTimeout }).toMatch(/^(bound|empty|default)$/);
      expect((await entityOf(page, localPlayerId)).armorRenderSlots.find(slot => slot.slot === servedLegArmorRenderSlot)?.itemId).toBe(servedLegArmor.itemId);
      await equipItems(page, [{ slot: capturedBow.slot, itemId: null }, servedLeftHandOneHander]);
      await expectDiagnosticGaps(page, ["slot 11 item:5802 gap: actor-default-unresolved:LeftHandBone"]);
      await equipItems(page, [capturedShield]);
      await expectDiagnosticGaps(page, ["slot 13 item:20 gap: actor-default-unresolved:LeftArmBone"]);
      expect((await entityOf(page, localPlayerId)).attachments.filter(attachment => attachment.id.startsWith("render-slot:"))).toEqual([]);
      expect(pageErrors).toEqual([]);
    });

    test("routes a spawned FFighter pawn in direct class-id mode at the attach scale of its served collision", async ({ page }) => {
      test.setTimeout(sandboxWorldReadyTimeout + attachSettleTimeout * 3);
      const pageErrors = await openWorld(page);
      const ffighter = await servedFFighterProfile(page);
      expect({ collisionRadius: ffighter.collisionRadius, collisionHeight: ffighter.collisionHeight }).toEqual(playerMeshTypesFFighterCollision);
      const remoteId = await spawnCharacter(page, ffighter.chargrpIndex);
      await equipItems(page, [capturedSword, capturedShield], remoteId);
      await expect.poll(async () => (await renderSlotAttachment(page, 10, remoteId))?.weaponAttach ?? null, { timeout: attachSettleTimeout })
        .toMatchObject({ slot: 10, idMode: "direct-class-id", itemId: 7826, boneProperty: "RightHandBone",
          scale: { value: attachScaleOf(ffighter.collisionRadius, ffighter.collisionHeight), collisionRadius: ffighter.collisionRadius,
            collisionHeight: ffighter.collisionHeight } });
      expect((await renderSlotAttachment(page, 10, remoteId))!.weaponAttach!.scale.value.toFixed(5)).toBe(plan14FFighterAttachScale);
      expect((await entityOf(page, remoteId)).missingAssetDiagnostic ?? "").not.toContain("weapon-attach-remote-pawn-class-id-path-unwired");
      const ffighterLeftArmBone = classDefaultBoneOf(ffighter.actorClassDefaults, "LeftArmBone");
      if (ffighterLeftArmBone === null) {
        await expectDiagnosticGaps(page, ["slot 13 item:20 gap: actor-default-unresolved:LeftArmBone"], remoteId);
      } else {
        await expectRenderSlotUnderBone(page, 13, ffighterLeftArmBone, remoteId);
        await page.screenshot({ path: resolve(evidenceDirectory, "weapon-attach-remote-sword-shield-1440x900.png") });
      }
      expect(pageErrors).toEqual([]);
    });

    test("hangs bow 13 on slot 11 and shield 20 on slot 13 under the served left bones, and sword with shield on slots 10 and 13", async ({ page }) => {
      test.setTimeout(sandboxWorldReadyTimeout + attachSettleTimeout * 4);
      const pageErrors = await openWorld(page);
      const leftHandBone = await servedClassDefaultBone(page, "LeftHandBone"), leftArmBone = await servedClassDefaultBone(page, "LeftArmBone");
      test.skip(leftHandBone === null || leftArmBone === null, "the served profile carries no left bones yet (before A1)");
      await equipItems(page, [capturedBow]);
      await expectRenderSlotUnderBone(page, 11, leftHandBone!);
      await page.screenshot({ path: resolve(evidenceDirectory, "weapon-attach-bow-13-1440x900.png") });
      await equipItems(page, [{ slot: capturedBow.slot, itemId: null }, capturedShield]);
      await expectRenderSlotUnderBone(page, 13, leftArmBone!);
      await equipItems(page, [capturedSword]);
      await expectRenderSlotUnderBone(page, 10, await requiredServedBone(page, "RightHandBone"));
      await expectRenderSlotUnderBone(page, 13, leftArmBone!);
      await page.screenshot({ path: resolve(evidenceDirectory, "weapon-attach-sword-shield-1440x900.png") });
      expect(pageErrors).toEqual([]);
    });
  });

  test.describe("at 932 x 430 landscape", () => {
    test.use(landscapePhone);

    test("hangs sword 7826 on slot 10 on the landscape phone", async ({ page }) => {
      test.setTimeout(sandboxWorldReadyTimeout + attachSettleTimeout);
      const pageErrors = await openWorld(page);
      await equipItems(page, [capturedSword]);
      await expect.poll(async () => (await renderSlotAttachment(page, 10))?.weaponAttach?.slot ?? null, { timeout: attachSettleTimeout }).toBe(10);
      await page.screenshot({ path: resolve(evidenceDirectory, "weapon-attach-7826-932x430.png") });
      expect(pageErrors).toEqual([]);
    });

    test("hangs sword 7826 and shield 20 on slots 10 and 13 on the landscape phone", async ({ page }) => {
      test.setTimeout(sandboxWorldReadyTimeout + attachSettleTimeout * 2);
      const pageErrors = await openWorld(page);
      const leftArmBone = await servedClassDefaultBone(page, "LeftArmBone");
      test.skip(leftArmBone === null, "the served profile carries no LeftArmBone yet (before A1)");
      await equipItems(page, [capturedSword, capturedShield]);
      await expectRenderSlotUnderBone(page, 10, await requiredServedBone(page, "RightHandBone"));
      await expectRenderSlotUnderBone(page, 13, leftArmBone!);
      await page.screenshot({ path: resolve(evidenceDirectory, "weapon-attach-sword-shield-932x430.png") });
      expect(pageErrors).toEqual([]);
    });
  });
});
