import { expect, test, type Page } from "@playwright/test";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { boundAliasStatuses } from "../../src/assets/native/nativeAnimationAliases";
import { remotePawnWeaponAttachUnwiredReason } from "../../src/assets/native/remotePawnWeaponAttachGap";
import { desktopViewport, expectNoHorizontalScrollOnPortraitPhone, landscapePhone } from "./browserViewports";
import { pickNpcWithDistinctMeleeAttackClips, type DistinctMeleeAttackNpc } from "./support/distinctMeleeAttackNpc";
import { newestSpawnedNpcEntityId } from "./support/newestSpawnedNpcEntityId";
import { sandboxWorldReadyTimeout, showSandboxTab } from "./support/sandboxCastPicker";
import { despawnEntity, despawnServedGreaterMusveren, framePawn, withNativeWorldPage, type FramedPawn } from "./support/spawnedPawnPage";

interface ServedClipReference {
  readonly key: string;
  readonly status: string;
  readonly matchingExportedClips: readonly { readonly name: string }[];
}

interface ServedNpcProfile {
  readonly npcId: number;
  readonly modelCatalogId?: string;
  readonly animationFamilies?: { readonly gaps: readonly { readonly family: string; readonly reason: string }[] };
  readonly animationFamilyClips?: { readonly clipResolution: { readonly references: readonly ServedClipReference[] } };
  readonly animationRates?: { readonly arrays: Readonly<Record<string, { readonly values: readonly (number | null)[] }>> };
}

interface ServedCatalog {
  readonly models: readonly { readonly id: string }[];
  readonly npcProfiles?: readonly { readonly manifest: string }[];
}

interface SpawnedNpc extends FramedPawn {
  readonly modelId: string | null;
  readonly missingAssetDiagnostic: string | null;
}

type ObservedSelection = "standingWait" | "walk" | "run" | "waitTypeTransition" | "playWaiting";

type ExpectedKeySelection =
  | { readonly kind: "play"; readonly clip: string }
  | { readonly kind: "gap"; readonly reasonSuffix: string }
  | { readonly kind: "keep-current" };

const laneName = "integration";
const storeRoot = resolve("artifacts/lane-store", laneName, "l2");
const locomotionEvidenceDirectory = resolve("artifacts/locomotion-evidence");
const traderNpcId = 30001;
const capturedSwordItemId = 7826;
const modelLoadTimeout = 120_000;
const obliqueViewRadians = Math.PI / 4;
const assertedWeaponTypes = [0, 1] as const;
const assertedFamilies = ["WaitAnimName", "WalkAnimName", "RunAnimName", "DeathAnimName", "DeathWaitAnimName", "DeathStandAnimName"] as const;
const boundReferenceStatuses: ReadonlySet<string> = new Set(boundAliasStatuses);
const played = (family: string, weaponType: number) => `${family}[${weaponType}]`;
const meleePlayRateScale = Math.fround(1.1);
const meleeTweenSecondsTimesRate = Math.fround(0.1);

function servedNpcProfiles(): readonly ServedNpcProfile[] {
  const catalog = JSON.parse(readFileSync(resolve(storeRoot, "catalog.json"), "utf8")) as ServedCatalog;
  const modelIds = new Set(catalog.models.map(model => model.id));
  return (catalog.npcProfiles ?? [])
    .flatMap(pack => (JSON.parse(readFileSync(resolve(storeRoot, pack.manifest.slice("/l2/".length)), "utf8")) as { profiles: ServedNpcProfile[] }).profiles)
    .filter(profile => profile.animationFamilyClips !== undefined && profile.modelCatalogId !== undefined && modelIds.has(profile.modelCatalogId))
    .sort((first, second) => first.npcId - second.npcId);
}

function expectedSelectionOfKey(profile: ServedNpcProfile, key: string): ExpectedKeySelection {
  const reference = profile.animationFamilyClips!.clipResolution.references.find(candidate => candidate.key === key);
  if (reference !== undefined) {
    return boundReferenceStatuses.has(reference.status) ? { kind: "play", clip: reference.matchingExportedClips[0]!.name }
      : { kind: "gap", reasonSuffix: `${key}:${reference.status}` };
  }
  const family = key.slice(0, key.indexOf("["));
  const familyGap = profile.animationFamilies?.gaps.find(gap => gap.family === family);
  return familyGap === undefined ? { kind: "keep-current" } : { kind: "gap", reasonSuffix: `${key}:${familyGap.reason}` };
}

const everyAssertedKeyBound = (profile: ServedNpcProfile) => assertedWeaponTypes.every(weaponType => assertedFamilies
  .every(family => expectedSelectionOfKey(profile, played(family, weaponType)).kind === "play"));

function chosenNpcProfile(): ServedNpcProfile | null {
  const profiles = servedNpcProfiles();
  return profiles.find(everyAssertedKeyBound) ?? profiles.find(profile => profile.npcId === traderNpcId) ?? null;
}

const spawnedNpc = (page: Page, entityId: string) => page.evaluate(id => {
  const entity = window.__nativeSlice!.snapshot().entities.find(candidate => candidate.id === id);
  if (entity === undefined) throw new Error(`${id} is not in the snapshot`);
  return entity as unknown as SpawnedNpc;
}, entityId);

const localPlayer = (page: Page) => page.evaluate(() => {
  const entity = window.__nativeSlice!.snapshot().entities.find(candidate => candidate.id === "local-player");
  if (entity === undefined) throw new Error("local-player is not in the snapshot");
  return { position: entity.position, animationSequence: entity.animationSequence };
});

const npcLocomotionRow = (page: Page, entityId: string) => page.evaluate(id =>
  (window.__nativeSlice!.snapshot().spawnedPawnLocomotion ?? []).find(row => row.entityId === id) ?? null, entityId);

async function expectKeySelection(page: Page, entityId: string, profile: ServedNpcProfile, key: string,
  playedSelection: ObservedSelection, decidedSelection: Exclude<ObservedSelection, "playWaiting">): Promise<void> {
  const expected = expectedSelectionOfKey(profile, key);
  if (expected.kind === "play") {
    await expect.poll(async () => (await npcLocomotionRow(page, entityId))?.locomotion?.lastPlayed[playedSelection] ?? null, { timeout: modelLoadTimeout })
      .toEqual({ key, clip: expected.clip });
    return;
  }
  const decision = async () => (await npcLocomotionRow(page, entityId))?.locomotion?.[decidedSelection] ?? null;
  if (expected.kind === "keep-current") {
    await expect.poll(decision, { timeout: modelLoadTimeout }).toEqual({ status: "keep-current", key, cause: "none-name" });
    return;
  }
  await expect.poll(async () => {
    const choice = await decision();
    return choice?.status === "gap" && choice.reason.endsWith(expected.reasonSuffix);
  }, { timeout: modelLoadTimeout }).toBe(true);
}

async function spawnNpcFromPicker(page: Page, npcId: number, rightHandItemId: number): Promise<string> {
  await page.getByTestId("sandbox-spawn-npc-move-type-option-walk").click();
  await page.getByTestId("sandbox-spawn-npc-npcId").fill(String(npcId));
  await page.getByTestId("sandbox-spawn-npc-rightHandItemId").fill(String(rightHandItemId));
  await page.getByTestId("sandbox-spawn-npc-leftHandItemId").fill("0");
  await page.getByTestId("sandbox-spawn-npc-submit").click();
  await expect(page.getByTestId("sandbox-spawn-note")).toHaveText(`npc:${npcId} converted`);
  const entityId = await newestSpawnedNpcEntityId(page, npcId);
  await expect.poll(async () => (await spawnedNpc(page, entityId)).modelId, { timeout: modelLoadTimeout }).not.toBeNull();
  await page.getByTestId("sandbox-npc-locomotion-reread").click();
  await page.getByTestId("sandbox-npc-locomotion-npc").locator("select").selectOption(entityId);
  return entityId;
}

async function pressNpcLocomotion(page: Page, action: string, entityId: string): Promise<void> {
  await page.getByTestId(`sandbox-npc-locomotion-${action}`).click();
  await expect(page.getByTestId("sandbox-npc-locomotion-note")).toHaveText(new RegExp(` sent for ${entityId}$`));
}

async function screenshotNpc(page: Page, entityId: string, name: string): Promise<void> {
  await page.getByTestId("dev-sheet-toggle").click();
  await framePawn(page, await spawnedNpc(page, entityId), obliqueViewRadians);
  await page.screenshot({ path: resolve(locomotionEvidenceDirectory, name) });
  await page.getByTestId("dev-sheet-toggle").click();
}

async function selectLocalPlayer(page: Page): Promise<void> {
  await page.getByTestId("dev-sheet-toggle").click();
  const localPlayerLabel = page.locator('.entity-label[data-entity-id="local-player"]');
  await expect(localPlayerLabel).toBeInViewport();
  await localPlayerLabel.click();
  await expect(localPlayerLabel).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("dev-sheet-toggle").click();
}

async function attackLocalPlayerWhileItMoves(page: Page, entityId: string): Promise<void> {
  await selectLocalPlayer(page);
  const localPlayerBefore = await localPlayer(page);
  const destination = { x: localPlayerBefore.position.x + .35, y: localPlayerBefore.position.y, z: localPlayerBefore.position.z + .15 };
  const attackRecordCount = await page.evaluate(() => (window.__nativeSlice!.snapshot().attackRecords ?? []).length);
  await page.evaluate(position => {
    window.__nativeSlice!.dispatch({ type: "move-local", position });
    document.querySelector<HTMLButtonElement>('[data-testid="sandbox-npc-locomotion-attack-submit"]')!.click();
  }, destination);
  await expect(page.getByTestId("sandbox-npc-locomotion-note"))
    .toHaveText(`attack sent from ${entityId} to local-player with flags 0, soulshot off`);
  expect((await page.evaluate(() => window.__nativeSlice!.snapshot().attackRecords ?? [])).slice(attackRecordCount))
    .toEqual([{ type: "attack", attackerId: entityId, targetId: "local-player", flags: 0, soulshot: false }]);
  expect((await localPlayer(page)).animationSequence).toBe(localPlayerBefore.animationSequence);
  await expect.poll(async () => (await localPlayer(page)).position.x, { timeout: 20_000 })
    .toBeGreaterThan(localPlayerBefore.position.x + .3);
}

function servedAttackRate(profile: ServedNpcProfile, key: string, attackSpeedRate: number): number | null {
  const slot = /^Atk0([123])AnimName\[([0-9])\]$/.exec(key);
  if (slot === null) throw new Error(`${key} names no Atk01 to Atk03AnimName slot`);
  const authored = profile.animationRates?.arrays[`Atk0${slot[1]}AnimRate`]?.values[Number(slot[2])];
  if (authored === undefined || authored === null) return null;
  return Math.fround(attackSpeedRate) * (authored === 0 ? 1 : Math.fround(authored));
}

async function attackLocalPlayerWithDistinctMeleeClips(page: Page, pick: DistinctMeleeAttackNpc<ServedNpcProfile>): Promise<void> {
  const { profile, weaponType, drawnClips } = pick;
  const entityId = await spawnNpcFromPicker(page, profile.npcId, weaponType === 0 ? 0 : capturedSwordItemId);
  await expect.poll(async () => (await npcLocomotionRow(page, entityId))?.weaponType, { timeout: modelLoadTimeout })
    .toEqual({ status: "resolved", weaponType });
  await selectLocalPlayer(page);
  const attackRecordCount = await page.evaluate(() => (window.__nativeSlice!.snapshot().attackRecords ?? []).length);
  await page.getByTestId("sandbox-npc-locomotion-attack-submit").click();
  await expect(page.getByTestId("sandbox-npc-locomotion-note"))
    .toHaveText(`attack sent from ${entityId} to local-player with flags 0, soulshot off`);
  expect((await page.evaluate(() => window.__nativeSlice!.snapshot().attackRecords ?? [])).slice(attackRecordCount))
    .toEqual([{ type: "attack", attackerId: entityId, targetId: "local-player", flags: 0, soulshot: false }]);
  await expect.poll(async () => (await npcLocomotionRow(page, entityId))?.meleeAttack?.last?.status, { timeout: modelLoadTimeout }).toBe("play");
  const melee = (await npcLocomotionRow(page, entityId))!.meleeAttack!;
  if (melee.last?.status !== "play") throw new Error(`${entityId} played no attack clip`);
  expect(melee.attacks).toBe(1);
  expect(drawnClips).toContain(melee.last.clip);
  expect(melee.last.key).toMatch(new RegExp(`^Atk0[123]AnimName\\[${weaponType}\\]$`));
  expect(melee.lastPlayAnim?.clip).toBe(melee.last.clip);
  const { attackSpeedRate } = melee;
  if (attackSpeedRate === null) {
    expect(melee.namedGaps.map(gap => gap.name)).toContain("attack-speed-rate-unserved");
  } else {
    const attackRate = servedAttackRate(profile, melee.last.key, attackSpeedRate);
    expect(melee.lastPlayAnim?.pacing).toEqual(attackRate === null ? { status: "unserved", missingInputs: ["attack-anim-rate-unserved"] }
      : { status: "served", attackRate, rate: Math.fround(attackRate * meleePlayRateScale), tweenSeconds: Math.fround(meleeTweenSecondsTimesRate / attackRate) });
  }
  await despawnEntity(page, entityId);
}

async function runNpcLocomotionSequence(page: Page, profile: ServedNpcProfile, weaponType: number, screenshotSuffix: string | null): Promise<void> {
  const entityId = await spawnNpcFromPicker(page, profile.npcId, weaponType === 0 ? 0 : capturedSwordItemId);
  await expect.poll(async () => (await npcLocomotionRow(page, entityId))?.weaponType, { timeout: modelLoadTimeout })
    .toEqual({ status: "resolved", weaponType });
  if (weaponType !== 0) {
    await expect.poll(async () => (await spawnedNpc(page, entityId)).missingAssetDiagnostic ?? "", { timeout: modelLoadTimeout })
      .toContain(`item:${capturedSwordItemId} gap: ${remotePawnWeaponAttachUnwiredReason}`);
  }
  const expectKey = (family: string, playedSelection: ObservedSelection, decidedSelection: Exclude<ObservedSelection, "playWaiting">) =>
    expectKeySelection(page, entityId, profile, played(family, weaponType), playedSelection, decidedSelection);
  await expectKey("WaitAnimName", "standingWait", "standingWait");
  if (screenshotSuffix !== null) await screenshotNpc(page, entityId, `npc-wait-${screenshotSuffix}.png`);
  await pressNpcLocomotion(page, "run-in-place", entityId);
  await expectKey("WalkAnimName", "walk", "walk");
  await page.getByTestId("sandbox-npc-locomotion-move-type-option-run").click();
  await pressNpcLocomotion(page, "change-move-type", entityId);
  await expect.poll(async () => (await npcLocomotionRow(page, entityId))?.gait).toBe("run");
  await expectKey("RunAnimName", "run", "run");
  if (screenshotSuffix !== null) await screenshotNpc(page, entityId, `npc-run-${screenshotSuffix}.png`);
  await pressNpcLocomotion(page, "stand-in-place", entityId);
  await pressNpcLocomotion(page, "die", entityId);
  await expectKey("DeathAnimName", "waitTypeTransition", "waitTypeTransition");
  await expectKey("DeathWaitAnimName", "playWaiting", "standingWait");
  if (screenshotSuffix !== null) await screenshotNpc(page, entityId, `npc-death-wait-${screenshotSuffix}.png`);
  await pressNpcLocomotion(page, "revive", entityId);
  await expectKey("DeathStandAnimName", "waitTypeTransition", "waitTypeTransition");
  await attackLocalPlayerWhileItMoves(page, entityId);
  await despawnEntity(page, entityId);
}

test.describe("spawned NPC locomotion through the picker on the integration store", () => {
  test.skip(process.env.NATIVE_STORE_ROOT !== laneName, "run with NATIVE_STORE_ROOT=integration");
  test.skip(!existsSync(resolve(storeRoot, "catalog.json")), "the integration union has no catalog; rebuild the union first");

  for (const [device, options] of [["1440x900", { viewport: desktopViewport }], ["932x430", landscapePhone]] as const) {
    test(`a served NPC waits, walks, runs, dies to DeathWait, revives and attacks the moving local player on its served family keys for CurWeaponType 0 and 1, and an NPC with distinct Atk01 to Atk03 plays one of them at ${device}`, async ({ browser }) => {
      test.setTimeout(sandboxWorldReadyTimeout + modelLoadTimeout * 24);
      const profile = chosenNpcProfile();
      test.skip(profile === null, "no served NPC profile with a model carries animationFamilyClips; the plan 87 npc-profile-pack reseal serves them");
      const meleePick = pickNpcWithDistinctMeleeAttackClips(servedNpcProfiles(), assertedWeaponTypes, boundReferenceStatuses);
      if (meleePick === null) throw new Error("no served NPC binds distinct Atk01 to Atk03AnimName clips at CurWeaponType 0 or 1");
      mkdirSync(locomotionEvidenceDirectory, { recursive: true });
      await withNativeWorldPage(browser, options, async page => {
        await despawnServedGreaterMusveren(page);
        await showSandboxTab(page);
        for (const weaponType of assertedWeaponTypes) await runNpcLocomotionSequence(page, profile!, weaponType, weaponType === 0 ? device : null);
        await attackLocalPlayerWithDistinctMeleeClips(page, meleePick);
        if (device === "932x430") await expectNoHorizontalScrollOnPortraitPhone(page);
      });
    });
  }
});
