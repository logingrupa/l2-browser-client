import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { desktopViewport, expectNoHorizontalScrollOnPortraitPhone, landscapePhone } from "./browserViewports";
import { sandboxWorldReadyTimeout, skipUnlessSharedOrIntegrationStore } from "./support/sandboxCastPicker";
import { despawnEntity, despawnServedGreaterMusveren, withNativeWorldPage } from "./support/spawnedPawnPage";

interface ServedPlayerProfile {
  readonly chargrpIndex?: number;
  readonly clips: Readonly<Record<string, string>>;
}

interface PlayAnimationPawnRead {
  readonly activeClip: string | null;
  readonly standingWaitClip: string | null;
  readonly updateMovementAnimType: number | null;
}

const rw16PlayAnimationCitation = "rea-deliveries/20261231-wait-movement-rw16 RW16-4 q4.json de0d3bf2";
const servedCatalogPath = "/l2/catalog.json";
const characterTemplateIndex = 0;
const namedClipWireKind = 0;
const exPlayAnimationUpdateMovementAnimType = 2;
const clearedUpdateMovementAnimType = 0;
const socialAliasPattern = /^social\d+$/;
const modelLoadTimeout = 120_000;
const clipEndTimeout = 60_000;

async function servedSocialClipOfTemplate(request: APIRequestContext, templateIndex: number): Promise<string | null> {
  const catalog = await (await request.get(servedCatalogPath)).json() as { playerProfiles?: { manifest: string }[] };
  for (const record of catalog.playerProfiles ?? []) {
    const profiles = (await (await request.get(record.manifest)).json() as { profiles: ServedPlayerProfile[] }).profiles;
    const profile = profiles.find(candidate => candidate.chargrpIndex === templateIndex);
    if (profile === undefined) continue;
    const socialAlias = Object.keys(profile.clips).filter(alias => socialAliasPattern.test(alias)).sort()[0];
    return socialAlias === undefined ? null : profile.clips[socialAlias]!;
  }
  return null;
}

async function spawnTemplateCharacter(page: Page, templateIndex: number): Promise<string> {
  const entityIdPrefix = `character-${templateIndex}-`;
  await page.evaluate(index => window.__nativeSlice!.dispatch({ type: "spawn-character", characterTemplateIndex: index, locomotion: "run" }), templateIndex);
  await expect.poll(() => page.evaluate(prefix => window.__nativeSlice!.snapshot().entities
    .some(entity => entity.id.startsWith(prefix) && entity.modelId !== null), entityIdPrefix), { timeout: modelLoadTimeout }).toBe(true);
  return page.evaluate(prefix => window.__nativeSlice!.snapshot().entities.find(entity => entity.id.startsWith(prefix))!.id, entityIdPrefix);
}

const playAnimationPawnRead = (page: Page, entityId: string) => page.evaluate((id): PlayAnimationPawnRead => {
  const snapshot = window.__nativeSlice!.snapshot();
  const entity = snapshot.entities.find(candidate => candidate.id === id);
  const spawned = (snapshot.spawnedPawnLocomotion ?? []).find(row => row.entityId === id);
  const locomotion = spawned?.pawn === "character" ? spawned.locomotion : null;
  return { activeClip: (entity as { playback?: { activeClip: string } } | undefined)?.playback?.activeClip ?? null,
    standingWaitClip: locomotion?.lastPlayed.standingWait?.clip ?? null, updateMovementAnimType: locomotion?.waitPose.updateMovementAnimType ?? null };
}, entityId);

test.describe(`ExPlayAnimation kind 0 plays a served clip once on a sandbox character (${rw16PlayAnimationCitation})`, () => {
  for (const [device, options] of [["1440x900", { viewport: desktopViewport }], ["932x430", landscapePhone]] as const) {
    test(`plays the template's served social clip with update type 2, then returns to its wait with the gate clear at ${device}`, async ({ browser }) => {
      test.setTimeout(sandboxWorldReadyTimeout + modelLoadTimeout + clipEndTimeout * 2);
      skipUnlessSharedOrIntegrationStore("a served player profile with a social clip");
      await withNativeWorldPage(browser, options, async page => {
        const clip = await servedSocialClipOfTemplate(page.request, characterTemplateIndex);
        test.skip(clip === null, `character template ${characterTemplateIndex} serves no social clip alias`);
        await despawnServedGreaterMusveren(page);
        const entityId = await spawnTemplateCharacter(page, characterTemplateIndex);
        await expect.poll(async () => {
          const read = await playAnimationPawnRead(page, entityId);
          return read.standingWaitClip !== null && read.activeClip === read.standingWaitClip;
        }, { timeout: modelLoadTimeout }).toBe(true);
        const waitClip = (await playAnimationPawnRead(page, entityId)).standingWaitClip;
        await page.evaluate(command => window.__nativeSlice!.dispatch(command),
          { type: "play-animation" as const, entityId, wireKind: namedClipWireKind, clip: clip! });
        await expect.poll(() => playAnimationPawnRead(page, entityId), { timeout: clipEndTimeout })
          .toMatchObject({ activeClip: clip, updateMovementAnimType: exPlayAnimationUpdateMovementAnimType });
        await expect.poll(() => playAnimationPawnRead(page, entityId), { timeout: clipEndTimeout })
          .toMatchObject({ activeClip: waitClip, updateMovementAnimType: clearedUpdateMovementAnimType });
        await despawnEntity(page, entityId);
        if (device === "932x430") await expectNoHorizontalScrollOnPortraitPhone(page);
      });
    });
  }
});
