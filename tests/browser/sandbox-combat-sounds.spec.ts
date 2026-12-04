import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { nativePlaySoundGain } from "../../src/audio/nativePlaySoundGain";
import { desktopViewport } from "./browserViewports";
import { nativeSandboxStaged, nativeSandboxStagingRequirement, sandboxStartRoute } from "./nativeSandboxRoute";
import { newestSpawnedNpcEntityId } from "./support/newestSpawnedNpcEntityId";
import { equipServedHandnessOneWeapon } from "./support/powerStrikeDispatchCast";

const gremlinNpcId = 20001;
const worldReadyTimeout = 240_000;
const modelLoadTimeout = 90_000;
const combatSoundTimeout = 30_000;
const standingGapNames = ["cursed-weapon-level-source", "attack-clip-weapon-type-unported", "riding-weapon-type", "soulshot-wire-argument-hop", "shield-defense-fallback",
  "equipped-item-bundles-not-built", "skill-effect-shot-upstream-gates-unaudited", "process-hit-wall-defense-not-ported"];
const characterSoundPlaySoundVolume = 0.9803921580314636;
const characterSoundBaseGain = nativePlaySoundGain(250, 30, null).gain;
const oneHandedAttackVoiceBundleId = "actor-sounds:character:0:attack-voice:1";

test.skip(process.env.NATIVE_STORE_ROOT !== undefined, "runs on the served store; unset NATIVE_STORE_ROOT");
test.skip(!nativeSandboxStaged, nativeSandboxStagingRequirement);

function servedCombatAudioIds(): readonly string[] {
  const catalog = JSON.parse(readFileSync(resolve("public/l2/catalog.json"), "utf8")) as { combatAudio?: { id: string }[] };
  return (catalog.combatAudio ?? []).map(record => record.id);
}

const combatInspection = (page: Page) => page.evaluate(() => {
  if (!window.__nativeSlice) throw new Error("Native slice is not ready.");
  const combat = window.__nativeSlice.snapshot().nativeAudio?.combat;
  if (!combat) throw new Error("The native slice snapshot has no combat sound inspection.");
  return combat;
});

const actorSoundNotes = (page: Page) => page.getByTestId("sandbox-actor-sounds-note").allTextContents();
const localPlayerSoundNote = async (page: Page) => (await actorSoundNotes(page)).find(text => text.startsWith("local-player: ")) ?? "";

async function openSandboxSoundNotes(page: Page): Promise<string[]> {
  const pageErrors: string[] = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  await page.goto(sandboxStartRoute);
  await expect(page.locator('body[data-world-state="ready"]')).toHaveCount(1, { timeout: worldReadyTimeout });
  await page.getByTestId("dev-sheet-toggle").click();
  await page.getByTestId("dev-tab-sandbox").click();
  return pageErrors;
}

async function spawnBoundGremlin(page: Page): Promise<string> {
  await page.getByTestId("sandbox-spawn-npc-npcId").fill(String(gremlinNpcId));
  await page.getByTestId("sandbox-spawn-npc-submit").click();
  const gremlinEntityId = await newestSpawnedNpcEntityId(page, gremlinNpcId);
  await expect.poll(async () => (await actorSoundNotes(page)).some(text => text.startsWith(`${gremlinEntityId}: actor-sounds:npc:${gremlinNpcId} bound`)),
    { timeout: modelLoadTimeout }).toBe(true);
  return gremlinEntityId;
}

async function attackAndAwaitRoles(page: Page, targetId: string, roles: readonly string[]) {
  await page.evaluate(id => window.__nativeSlice!.dispatch({ type: "attack", targetId: id, flags: 0, soulshot: false }), targetId);
  await expect.poll(async () => (await combatInspection(page)).recent.map(record => record.role), { timeout: combatSoundTimeout })
    .toEqual(expect.arrayContaining([...roles]));
  return combatInspection(page);
}

test.describe("sandbox combat sounds at 1440 x 900", () => {
  test.use({ viewport: desktopViewport });

  test("a supplied attack plays the local player's chargrp attack sound and the Gremlin's defense at the PlaySound output gain, with the damage gate and the named gaps listed", async ({ page }) => {
    test.setTimeout(worldReadyTimeout + 4 * modelLoadTimeout);
    const servedIds = servedCombatAudioIds();
    test.skip(!servedIds.some(id => id.startsWith("actor-sounds:character:")), "the served catalog holds no actor-sounds:character bundle yet");
    const pageErrors = await openSandboxSoundNotes(page);
    await expect.poll(() => localPlayerSoundNote(page), { timeout: modelLoadTimeout })
      .toMatch(/^local-player: actor-sounds:character:\d+ bound \d+ notify cues.*; action cue preview owns the notify cues in [^;]+; attack voice group 0: actor-sounds:character:\d+:attack-voice:0 (loaded|not in catalog)$/);
    const gremlinEntityId = await spawnBoundGremlin(page);
    const combat = await attackAndAwaitRoles(page, gremlinEntityId, ["attackItem", "defense", "damage"]);
    const roleRecord = (role: string) => combat.recent.find(record => record.role === role)!;
    expect(roleRecord("attackItem")).toMatchObject({ attackerId: "local-player", targetId: gremlinEntityId, pawnId: "local-player", outcome: "played",
      playSoundVolume: characterSoundPlaySoundVolume, radiusUnits: 30 });
    expect(roleRecord("attackItem").gain).toBeGreaterThan(0);
    expect(roleRecord("attackItem").gain).toBeLessThanOrEqual(characterSoundBaseGain);
    expect(roleRecord("attackItem").detail).toMatch(/^chargrp\.attack_sound\[\d\/\d\] .*GetAttackItemSound 0x1061ec50 \(verified-ca2 :13, verified-ca1 Corrected :29\) chargrp list at ALAudio\.int \[CharSound\]/);
    expect(roleRecord("defense")).toMatchObject({ pawnId: gremlinEntityId, outcome: "played" });
    expect(roleRecord("defense").detail).toMatch(/^npcgrp\.defense_sound.*GetDefenseItemSound 0x1061f0a0 \(verified-ca2\) npcgrp list.*column binding verified-ca3 :9-10/);
    expect(["played", "skipped"]).toContain(roleRecord("damage").outcome);
    expect(roleRecord("damage").detail).toMatch(/npcgrp|Random/);
    expect(combat.namedGaps.map(gap => gap.name)).toEqual(expect.arrayContaining(standingGapNames));
    await page.evaluate(targetId => window.__nativeSlice!.dispatch({ type: "attack", targetId, flags: 0x40, soulshot: false }), gremlinEntityId);
    await expect.poll(async () => (await combatInspection(page)).recent.some(record => record.role === "shield" && record.detail === "shield-defense-fallback"),
      { timeout: combatSoundTimeout }).toBe(true);
    expect(pageErrors).toEqual([]);
  });

  test("the served handness 1 weapon loads attack voice group 1, whose voice_snd_1hs voice plays at the notify volume and radius, and lists the unbuilt weapongrp attackItem bundle", async ({ page }) => {
    test.setTimeout(worldReadyTimeout + 4 * modelLoadTimeout);
    test.skip(!servedCombatAudioIds().includes(oneHandedAttackVoiceBundleId), `the served catalog holds no ${oneHandedAttackVoiceBundleId} bundle yet`);
    const pageErrors = await openSandboxSoundNotes(page);
    await equipServedHandnessOneWeapon(page);
    await expect.poll(() => localPlayerSoundNote(page), { timeout: modelLoadTimeout }).toMatch(new RegExp(`; attack voice group 1: ${oneHandedAttackVoiceBundleId} loaded$`));
    const gremlinEntityId = await spawnBoundGremlin(page);
    const combat = await attackAndAwaitRoles(page, gremlinEntityId, ["attackItem", "attackVoice", "defense"]);
    const roleRecord = (role: string) => combat.recent.find(record => record.role === role)!;
    expect(roleRecord("attackItem")).toMatchObject({ pawnId: "local-player", outcome: "listed", detail: "equipped-item-bundles-not-built:weapongrp/attackItem", gain: null });
    const voice = roleRecord("attackVoice");
    if (voice.outcome === "played") {
      expect(voice).toMatchObject({ pawnId: "local-player", object: expect.stringMatching(/MHFighter_1H_Atk_[1-5]$/),
        playSoundVolume: characterSoundPlaySoundVolume, radiusUnits: 30 });
      expect(voice.detail).toMatch(/^chargrp\.voice_snd_1hs\[[1-5]\/5\] ChrSound\.MHFighter_1H_Atk_[1-5]; /);
      expect(voice.gain).toBeGreaterThan(0);
      expect(voice.gain).toBeLessThanOrEqual(characterSoundBaseGain);
    } else {
      expect(voice).toMatchObject({ outcome: "skipped", detail: expect.stringMatching(/^appRand\(\) % 100 = \d+ > notify threshold 50$/) });
    }
    expect(roleRecord("defense")).toMatchObject({ pawnId: gremlinEntityId, outcome: "played" });
    expect(combat.namedGaps.map(gap => gap.name)).toEqual(expect.arrayContaining(["equipped-item-bundles-not-built", "attack-clip-weapon-type-unported"]));
    expect(pageErrors).toEqual([]);
  });
});
