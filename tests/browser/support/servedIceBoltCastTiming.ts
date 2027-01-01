import type { Page } from "@playwright/test";
import { listActorClips, type ActorClip, type ActorClipListing } from "../../../src/animation/actorClipPlayback";
import type { SkillCastHitOffsetAgent } from "../../../src/animation/skillCastHitOffset";
import { bindSkillAnimationSliceToListedClip, scheduleSkillCast } from "../../../src/animation/skillCastSchedule";
import { nativeClipNotifiesOfClip, parseActorClipEvents } from "../../../src/assets/native/actorClipEvents";
import { localPlayerLastSliceOverrideFlagClear, overrideLastSkillAnimationSlice } from "../../../src/assets/native/skillAnimationSelection";
import { validatePackageModel } from "../../../src/assets/package/readAssetPackage";
import { castClipClockStepperOf } from "../../unit/support/castClipClock";
import { readServedLocalPlayerPackage } from "./servedLocalPlayerPackage";

export const servedSkillgrpIceBoltMagicType = 1;
export const rw7Q1PlayerCastSpeedRateOfRw8Q3IceBoltCapture = 1;

export interface IceBoltCastTiming {
  readonly castSpeedRate: number;
  readonly magicSpeed: number;
  readonly playRate: number;
  readonly tweenSeconds: number;
  readonly aniDuesSeconds: readonly number[];
  readonly shotTimeSeconds: number;
}

const rw8Q3IceBoltTimingAtCaptureCastSpeed: IceBoltCastTiming = {
  castSpeedRate: rw7Q1PlayerCastSpeedRateOfRw8Q3IceBoltCapture,
  magicSpeed: 1,
  playRate: 1,
  tweenSeconds: Math.fround(0.2),
  aniDuesSeconds: [1.92994344, 2.34660983, 3.87994313],
  shotTimeSeconds: 2.84660983,
};

async function servedLocalPlayerClipListing(page: Page): Promise<ActorClipListing> {
  const archive = await readServedLocalPlayerPackage(page);
  const modelFile = archive.manifest.kind === "model" ? archive.manifest.model?.file : undefined;
  const modelBytes = modelFile === undefined ? undefined : archive.files.get(modelFile);
  if (modelBytes === undefined) throw new Error(`The served archive of ${archive.manifest.id} carries no model file.`);
  const loadedClips = validatePackageModel(modelBytes).animations.map(animation => {
    if (animation.name === null || animation.nativeDurationSeconds === null) {
      throw new Error(`The served model of ${archive.manifest.id} has a clip without a name or native duration.`);
    }
    return { name: animation.name, durationSeconds: animation.nativeDurationSeconds };
  });
  return listActorClips(loadedClips, parseActorClipEvents(archive.manifest.animationEvents));
}

async function servedFirstSkillCastInputs(page: Page) {
  return page.evaluate(() => {
    const skillCast = window.__nativeSlice!.snapshot().skillCast!;
    return { hitTimeMilliseconds: skillCast.lastCast?.hitTimeMilliseconds ?? null, castSpeedRate: skillCast.animation.castSpeedRate,
      selection: skillCast.animation.selection };
  });
}

export async function expectedIceBoltTimingAtServedCastSpeed(page: Page, servedAgent: SkillCastHitOffsetAgent): Promise<IceBoltCastTiming> {
  const { hitTimeMilliseconds, castSpeedRate, selection } = await servedFirstSkillCastInputs(page);
  if (castSpeedRate === null) throw new Error("The local player skill cast carries no served cast speed rate.");
  if (castSpeedRate === rw7Q1PlayerCastSpeedRateOfRw8Q3IceBoltCapture) return rw8Q3IceBoltTimingAtCaptureCastSpeed;
  if (hitTimeMilliseconds === null) throw new Error("The local player has no served skill cast hit time.");
  if (selection?.status !== "selected") throw new Error(`The Ice Bolt animation was not selected: ${selection?.reason ?? "no selection"}`);
  const listing = await servedLocalPlayerClipListing(page);
  const slices = overrideLastSkillAnimationSlice(selection.slices, localPlayerLastSliceOverrideFlagClear)
    .map(slice => bindSkillAnimationSliceToListedClip(slice, listing));
  const read = scheduleSkillCast({ slices, flexibleSlice: selection.flexibleSlice }, { hitTimeSeconds: hitTimeMilliseconds / 1000,
    magicType: servedSkillgrpIceBoltMagicType, castSpeedRate, hitOffsetAgent: servedAgent });
  if (read.status !== "scheduled") throw new Error(`The served Ice Bolt inputs do not schedule: ${read.reason}`);
  const { magicSpeed, playRate, tweenSeconds, aniDuesSeconds, shotTimeSeconds } = read.schedule;
  return { castSpeedRate, magicSpeed, playRate, tweenSeconds, aniDuesSeconds, shotTimeSeconds };
}

export async function servedLocalPlayerClip(page: Page, clipName: string): Promise<ActorClip> {
  const clip = (await servedLocalPlayerClipListing(page)).clips.find(listed => listed.name === clipName);
  if (clip === undefined) throw new Error(`The served local player model has no clip ${clipName}.`);
  return clip;
}

export function castTickEndOfTheFirstAttackShotAfterTheLaterSliceStart(shotSliceClip: ActorClip, playRate: number, sliceStartSeconds: number,
  castTickEndSeconds: readonly number[]): number | null {
  const attackShotOrdinals = new Set(nativeClipNotifiesOfClip(shotSliceClip.events, shotSliceClip.name)
    .flatMap(notify => notify.hitListRole === "attack-shot" ? [notify.eventOrdinal] : []));
  const clipClock = castClipClockStepperOf(shotSliceClip, "once", 0);
  let previousTickEndSeconds = sliceStartSeconds;
  for (const tickEndSeconds of castTickEndSeconds.filter(seconds => seconds > sliceStartSeconds)) {
    const clock = clipClock.advance(tickEndSeconds - previousTickEndSeconds, playRate);
    previousTickEndSeconds = tickEndSeconds;
    if (clock.firedNotifies.some(fired => attackShotOrdinals.has(fired.eventOrdinal))) return tickEndSeconds;
  }
  return null;
}
