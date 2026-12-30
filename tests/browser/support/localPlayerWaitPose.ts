import { expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { animationFamilyClipsOrUnavailableReason, memoizedAnimationFamilyClipsOrFailure } from "../../../src/assets/native/nativeAnimationFamilyClips";
import { standingWaitAnimationReasonPrefix } from "../../../src/assets/native/pawnLocomotionAnimationSelection";
import { pawnPlayAnimSequenceOfKey } from "../../../src/assets/native/pawnPlayAnimSequence";
import { waitPoseRw2 } from "../../fixtures/waitPoseRw2Fixture";
import { showSandboxTab } from "./sandboxCastPicker";
import { readServedLocalPlayerPackage } from "./servedLocalPlayerPackage";

export const waitPoseSettleTimeout = 30_000;

const localPlayerEntityId = "local-player";
const locomotionEvidenceDirectory = resolve("artifacts/locomotion-evidence");
const deathStandFamilyKey = "DeathStandAnimName[0]";
const deathStandClipUnresolvedGapName = "wait-anim-clip-unresolved:DeathStandAnimName";
const testMoveOffset = { x: .35, z: .15 };

type WaitPoseButton = "sit" | "stand" | "die" | "revive";

interface PlayedSelection { readonly key: string; readonly clip: string }

interface LocalPlayerWaitPose {
  readonly waitType: number;
  readonly dead: boolean;
  readonly lastTrigger: string | null;
  readonly transition: PlayedSelection | null;
  readonly playWaiting: PlayedSelection | null;
  readonly standingWait: PlayedSelection | null;
  readonly walk: PlayedSelection | null;
  readonly activeClip: string | null;
  readonly gapNames: readonly string[];
}

const sitTransition = { key: "SitAnimName[0]", clip: waitPoseRw2.sit.clip };
const sitWait = { key: "SitWaitAnimName[0]", clip: waitPoseRw2.sitWait.clip };
const standTransition = { key: "StandAnimName[0]", clip: waitPoseRw2.stand.clip };
const standingWait = { key: "WaitAnimName[0]", clip: waitPoseRw2.standWait.clip };
const walkOffTheSit = { key: "WalkAnimName[0]", clip: waitPoseRw2.moveFromSittingWalk.clip };
const deathTransition = { key: "DeathAnimName[0]", clip: waitPoseRw2.die.clip };
const deathWait = { key: "DeathWaitAnimName[0]", clip: waitPoseRw2.deathWait.clip };

const readLocalPlayerWaitPose = (page: Page) => page.evaluate((entityId): LocalPlayerWaitPose => {
  const snapshot = window.__nativeSlice!.snapshot();
  const locomotion = snapshot.pawnLocomotion;
  if (!locomotion) throw new Error("The native slice snapshot has no pawn locomotion.");
  return { waitType: locomotion.waitPose.waitType, dead: locomotion.waitPose.dead, lastTrigger: locomotion.waitPose.lastTrigger,
    transition: locomotion.lastPlayed.waitTypeTransition, playWaiting: locomotion.lastPlayed.playWaiting,
    standingWait: locomotion.lastPlayed.standingWait, walk: locomotion.lastPlayed.walk,
    activeClip: snapshot.entities.find(entity => entity.id === entityId)?.playback?.activeClip ?? null,
    gapNames: locomotion.waitPose.namedGaps.map(gap => gap.name) };
}, localPlayerEntityId);

async function expectLocalPlayerWaitPose(page: Page, expected: Partial<LocalPlayerWaitPose>): Promise<void> {
  await expect.poll(() => readLocalPlayerWaitPose(page), { timeout: waitPoseSettleTimeout }).toMatchObject(expected);
}

async function pressWaitPoseButton(page: Page, button: WaitPoseButton): Promise<void> {
  await page.getByTestId(`sandbox-wait-pose-${button}`).click();
  await expect(page.getByTestId("sandbox-wait-pose-note")).toHaveText(new RegExp(` sent for ${localPlayerEntityId}$`));
}

async function screenshotWithSheetClosed(page: Page, fileName: string): Promise<void> {
  await page.getByTestId("dev-sheet-toggle").click();
  mkdirSync(locomotionEvidenceDirectory, { recursive: true });
  await page.screenshot({ path: resolve(locomotionEvidenceDirectory, fileName) });
  await showSandboxTab(page);
}

async function servedDeathStandClip(page: Page): Promise<string | null> {
  const families = animationFamilyClipsOrUnavailableReason(memoizedAnimationFamilyClipsOrFailure(await readServedLocalPlayerPackage(page)),
    standingWaitAnimationReasonPrefix)();
  if (typeof families === "string") throw new Error(families);
  const sequence = pawnPlayAnimSequenceOfKey(families, deathStandFamilyKey, standingWaitAnimationReasonPrefix);
  return sequence.status === "play" ? sequence.clip : null;
}

async function moveLocalPlayerOffTheSit(page: Page): Promise<void> {
  const start = await page.evaluate(entityId => window.__nativeSlice!.snapshot().entities.find(entity => entity.id === entityId)!.position, localPlayerEntityId);
  await page.evaluate(position => window.__nativeSlice!.dispatch({ type: "move-local", position }),
    { x: start.x + testMoveOffset.x, y: start.y, z: start.z + testMoveOffset.z });
  await expect.poll(() => page.evaluate(entityId => window.__nativeSlice!.snapshot().entities.find(entity => entity.id === entityId)!.position.x,
    localPlayerEntityId), { timeout: waitPoseSettleTimeout }).toBeGreaterThan(start.x + testMoveOffset.x * .8);
  await expectLocalPlayerWaitPose(page, { waitType: 1, lastTrigger: "sit", transition: sitTransition, playWaiting: sitWait, walk: walkOffTheSit,
    standingWait, activeClip: standingWait.clip });
}

async function reviveLocalPlayer(page: Page): Promise<void> {
  const deathStandClip = await servedDeathStandClip(page);
  await pressWaitPoseButton(page, "revive");
  if (deathStandClip === null) {
    await expectLocalPlayerWaitPose(page, { dead: false, lastTrigger: "revive", transition: deathTransition, standingWait, activeClip: standingWait.clip });
    expect((await readLocalPlayerWaitPose(page)).gapNames).toContain(deathStandClipUnresolvedGapName);
    return;
  }
  expect(deathStandClip).toBe(waitPoseRw2.revive.clip);
  await expectLocalPlayerWaitPose(page, { dead: false, lastTrigger: "revive", transition: { key: deathStandFamilyKey, clip: deathStandClip },
    playWaiting: standingWait, activeClip: standingWait.clip });
  expect((await readLocalPlayerWaitPose(page)).gapNames).not.toContain(deathStandClipUnresolvedGapName);
}

export async function runLocalPlayerWaitPoseSequence(page: Page, device: string): Promise<void> {
  await expectLocalPlayerWaitPose(page, { waitType: 1, dead: false, lastTrigger: null, standingWait, activeClip: standingWait.clip });
  await showSandboxTab(page);
  await pressWaitPoseButton(page, "sit");
  await expectLocalPlayerWaitPose(page, { waitType: 0, lastTrigger: "sit", transition: sitTransition, playWaiting: sitWait, activeClip: sitWait.clip });
  await screenshotWithSheetClosed(page, `sit-wait-${device}.png`);
  await moveLocalPlayerOffTheSit(page);
  await pressWaitPoseButton(page, "sit");
  await expectLocalPlayerWaitPose(page, { waitType: 0, lastTrigger: "sit", transition: sitTransition, playWaiting: sitWait, activeClip: sitWait.clip });
  await pressWaitPoseButton(page, "stand");
  await expectLocalPlayerWaitPose(page, { waitType: 1, lastTrigger: "stand", transition: standTransition, playWaiting: standingWait,
    activeClip: standingWait.clip });
  await pressWaitPoseButton(page, "die");
  await expectLocalPlayerWaitPose(page, { waitType: 1, dead: true, lastTrigger: "die", transition: deathTransition, playWaiting: deathWait,
    activeClip: deathWait.clip });
  await screenshotWithSheetClosed(page, `death-wait-${device}.png`);
  await reviveLocalPlayer(page);
}
