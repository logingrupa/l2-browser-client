import type { Page } from "@playwright/test";
import type { HeldCastFrame, HeldSkillEffectActor } from "../../../src/runtime/castClockHold";
import type { CanvasPoint } from "../../../src/runtime/entityBodyScreenPoint";

type NativeSlice = NonNullable<Window["__nativeSlice"]>;
type CastCommand = Parameters<NativeSlice["dispatch"]>[0];

export type CastFrameMoment =
  | { readonly kind: "cast-seconds"; readonly castSeconds: number; readonly drawnActorObject: string | null }
  | { readonly kind: "shot"; readonly drawnActorObject: string }
  | { readonly kind: "cast-seconds-after-shot"; readonly castSecondsAfterShot: number; readonly drawnActorObject: string };

export interface CastSliceStart {
  readonly slice: number;
  readonly clip: string;
  readonly atSeconds: number;
}

interface EffectActorFrame {
  readonly actorObject: string;
  readonly screenPoints: readonly (CanvasPoint | null)[];
  readonly pixelsDrawnByActor: number;
}

export interface CapturedCastFrame {
  readonly castSeconds: number | null;
  readonly shotTransitionCastSeconds: number | null;
  readonly shotPastNotifyCastSeconds: number | null;
  readonly sliceStarts: readonly CastSliceStart[];
  readonly castTickEndSeconds: readonly number[];
  readonly framesHeldBeforeDrawn: number | null;
  readonly heldEffectActors: readonly HeldSkillEffectActor[];
  readonly effectActors: readonly EffectActorFrame[];
  readonly camera: { readonly target: readonly number[]; readonly alpha: number; readonly beta: number; readonly radius: number } | null;
  readonly canvasSize: { readonly width: number; readonly height: number };
  readonly pngDataUrl: string;
}

type CastFrameCaptureRequest =
  | { readonly kind: "no-cast" }
  | { readonly kind: "held-cast"; readonly castCommand: CastCommand; readonly moments: readonly CastFrameMoment[] };

export function pngBytesOf(frame: CapturedCastFrame): Buffer {
  const [, base64] = frame.pngDataUrl.split(",");
  if (base64 === undefined) throw new Error("The captured frame is not a base64 data URL.");
  return Buffer.from(base64, "base64");
}

async function captureFramesInPage(request: CastFrameCaptureRequest): Promise<CapturedCastFrame[]> {
  const nativeSlice = window.__nativeSlice!;
  const { holdCastClock, releaseCastClock, copyNextRenderedFrame, captureFrameVariants, worldPositionScreenPoint } = nativeSlice;
  if (holdCastClock === undefined || releaseCastClock === undefined || copyNextRenderedFrame === undefined || captureFrameVariants === undefined
    || worldPositionScreenPoint === undefined) {
    throw new Error("The native slice exposes no cast clock hold, frame copy, frame variant capture or world position screen point.");
  }
  const encodePng = async (frameCopy: OffscreenCanvas) => {
    const blob = await frameCopy.convertToBlob({ type: "image/png" });
    return new Promise<string>((done, fail) => {
      const reader = new FileReader();
      reader.onload = () => done(String(reader.result)); reader.onerror = () => fail(reader.error);
      reader.readAsDataURL(blob);
    });
  };
  const castTickEndSeconds: number[] = [];
  const recordCastTickEnd = (castSeconds: number) => { if (castTickEndSeconds.at(-1) !== castSeconds) castTickEndSeconds.push(castSeconds); };
  const describeFrame = async (frameCopy: OffscreenCanvas, held: HeldCastFrame<OffscreenCanvas> | null): Promise<CapturedCastFrame> => {
    if (held !== null) recordCastTickEnd(held.castSeconds);
    const snapshot = nativeSlice.snapshot(), schedule = snapshot.skillCast?.animation.schedule, effects = snapshot.skillCast?.effects;
    const shot = schedule?.status === "scheduled" ? schedule.transitions.find(transition => transition.kind === "shot") : undefined;
    const shotPastNotifyCastSeconds = schedule?.status === "scheduled" && shot?.kind === "shot" ? (shot.clipSeconds - shot.notifyClipSeconds) / schedule.playRate : null;
    const sliceStarts = schedule?.status === "scheduled"
      ? schedule.transitions.flatMap(transition => transition.kind === "slice" ? [{ slice: transition.slice, clip: transition.clip, atSeconds: transition.atSeconds }] : []) : [];
    const playingActors = (effects && "lastCast" in effects ? effects.lastCast?.actors ?? [] : []).filter(actor => actor.status === "playing");
    const actorObjects = [...new Set(playingActors.map(actor => actor.actorObject))];
    const variants = actorObjects.length === 0 ? [] : await captureFrameVariants([{ kind: "as-drawn" },
      ...actorObjects.map(actorObject => ({ kind: "skill-effect-actor-hidden" as const, actorObject }))]);
    const effectActors = actorObjects.map((actorObject, index) => ({ actorObject,
      screenPoints: playingActors.filter(actor => actor.actorObject === actorObject)
        .map(actor => worldPositionScreenPoint(actor.location[0], actor.location[1], actor.location[2])),
      pixelsDrawnByActor: variants[index + 1]!.pixelsDifferingFromFirst }));
    return { castSeconds: held?.castSeconds ?? null, shotTransitionCastSeconds: shot?.atSeconds ?? null, shotPastNotifyCastSeconds, sliceStarts,
      castTickEndSeconds: [...castTickEndSeconds], framesHeldBeforeDrawn: held?.framesHeldBeforeDrawn ?? null,
      heldEffectActors: held?.effectActors ?? [], effectActors,
      camera: snapshot.camera ? { target: snapshot.camera.target, alpha: snapshot.camera.alpha, beta: snapshot.camera.beta, radius: snapshot.camera.radius } : null,
      canvasSize: { width: frameCopy.width, height: frameCopy.height }, pngDataUrl: await encodePng(frameCopy) };
  };
  if (request.kind === "no-cast") return [await describeFrame(await copyNextRenderedFrame(), null)];
  const { castCommand, moments } = request;
  const drawnActorObjects = [...new Set(moments.flatMap(moment => moment.drawnActorObject === null ? [] : [moment.drawnActorObject]))];
  const warmUpCastHasEnded = (warmUpCast: number) => {
    const skillCast = nativeSlice.snapshot().skillCast, schedule = skillCast?.animation.schedule, effects = skillCast?.effects;
    if (schedule?.status === "gap") throw new Error(`The warm-up cast has no schedule: ${schedule.reason}`);
    if (effects !== undefined && "unavailable" in effects) throw new Error(`The warm-up cast has no skill effects: ${effects.unavailable}`);
    const failedPreparation = effects?.playbackPreparationFailures.find(failed => drawnActorObjects.includes(failed.actorObject));
    if (failedPreparation !== undefined) throw new Error(`The warm-up cast could not prepare ${failedPreparation.actorObject}: ${failedPreparation.failure}`);
    return skillCast?.animation.played === warmUpCast && schedule?.status === "scheduled" && schedule.transitions.some(transition => transition.kind === "ended")
      && effects?.liveActors === 0 && drawnActorObjects.every(actorObject => effects.preparedActorPlaybacks.includes(actorObject));
  };
  const runWarmUpCastToItsEnd = () => new Promise<void>((resolve, reject) => {
    const warmUpCast = (nativeSlice.snapshot().skillCast?.animation.played ?? 0) + 1;
    nativeSlice.dispatch(castCommand);
    const checkEachFrame = () => {
      try { if (warmUpCastHasEnded(warmUpCast)) { resolve(); return; } } catch (failure) { reject(failure); return; }
      requestAnimationFrame(checkEachFrame);
    };
    requestAnimationFrame(checkEachFrame);
  });
  await runWarmUpCastToItsEnd();
  const cast = (nativeSlice.snapshot().skillCast?.animation.played ?? 0) + 1, frames: CapturedCastFrame[] = [];
  let recordingCastTickEnds = true, castClock: { readonly castSeconds: number } | null = null;
  const recordCastTickEndEachFrame = () => {
    if (!recordingCastTickEnds) return;
    if (castClock === null) {
      const animation = nativeSlice.snapshot().skillCast?.animation;
      if (animation?.played === cast && animation.schedule?.status === "scheduled") castClock = animation.schedule;
    }
    if (castClock !== null) recordCastTickEnd(castClock.castSeconds);
    requestAnimationFrame(recordCastTickEndEachFrame);
  };
  let castDispatched = false;
  const holdAndDispatchOnce = (held: ReturnType<typeof holdCastClock>) => {
    if (!castDispatched) { castDispatched = true; nativeSlice.dispatch(castCommand); requestAnimationFrame(recordCastTickEndEachFrame); }
    return held;
  };
  const shotTransitionCastSeconds = () => {
    const schedule = nativeSlice.snapshot().skillCast?.animation.schedule;
    const shot = schedule?.status === "scheduled" ? schedule.transitions.find(transition => transition.kind === "shot") : undefined;
    if (shot === undefined) throw new Error(`Cast ${cast} held at its shot has no shot transition.`);
    return shot.atSeconds;
  };
  const stopOf = async (moment: CastFrameMoment) => {
    if (moment.kind === "shot") return { cast, kind: "shot" } as const;
    if (moment.kind === "cast-seconds") return { cast, kind: "cast-seconds", castSeconds: moment.castSeconds } as const;
    await holdAndDispatchOnce(holdCastClock({ drawnActorObject: null, stop: { cast, kind: "shot" } }));
    return { cast, kind: "cast-seconds", castSeconds: shotTransitionCastSeconds() + moment.castSecondsAfterShot } as const;
  };
  try {
    for (const moment of moments) {
      const stop = await stopOf(moment);
      const held = await holdAndDispatchOnce(holdCastClock({ drawnActorObject: moment.drawnActorObject, stop }));
      frames.push(await describeFrame(held.frameCopy, held));
    }
    return frames;
  } finally { recordingCastTickEnds = false; releaseCastClock(); }
}

export async function captureNoCastFrame(page: Page): Promise<CapturedCastFrame> {
  const [frame] = await page.evaluate(captureFramesInPage, { kind: "no-cast" } as const);
  return frame!;
}

export async function castAndCaptureHeldFrames(page: Page, castCommand: CastCommand, moments: readonly CastFrameMoment[]): Promise<CapturedCastFrame[]> {
  if (moments.length === 0) throw new RangeError("Capture at least one cast moment.");
  return page.evaluate(captureFramesInPage, { kind: "held-cast", castCommand, moments } as const);
}
