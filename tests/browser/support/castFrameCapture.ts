import type { Page } from "@playwright/test";
import type { CanvasPoint } from "../../../src/runtime/entityBodyScreenPoint";

type NativeSliceSnapshot = ReturnType<NonNullable<Window["__nativeSlice"]>["snapshot"]>;

export type CastFrameMoment =
  | { readonly kind: "no-cast" }
  | { readonly kind: "cast-start" }
  | { readonly kind: "cast-seconds"; readonly atLeastSeconds: number; readonly drawnActorObject: string | null }
  | { readonly kind: "shot"; readonly drawnActorObject: string };

interface EffectActorFrame {
  readonly actorObject: string;
  readonly screenPoints: readonly (CanvasPoint | null)[];
  readonly pixelsDrawnByActor: number;
}

export interface CapturedCastFrame {
  readonly castSeconds: number | null;
  readonly shotTransitionCastSeconds: number | null;
  readonly effectActors: readonly EffectActorFrame[];
  readonly camera: { readonly target: readonly number[]; readonly alpha: number; readonly beta: number; readonly radius: number } | null;
  readonly canvasSize: { readonly width: number; readonly height: number };
  readonly pngDataUrl: string;
}

export function pngBytesOf(frame: CapturedCastFrame): Buffer {
  const [, base64] = frame.pngDataUrl.split(",");
  if (base64 === undefined) throw new Error("The captured frame is not a base64 data URL.");
  return Buffer.from(base64, "base64");
}

export async function captureCastFrames(page: Page, moments: readonly CastFrameMoment[]): Promise<CapturedCastFrame[]> {
  return page.evaluate(moments => new Promise<CapturedCastFrame[]>((resolve, reject) => {
    const canvas = document.getElementById("canvas"), nativeSlice = window.__nativeSlice!;
    if (!(canvas instanceof HTMLCanvasElement)) { reject(new Error("The world canvas #canvas is missing.")); return; }
    if (nativeSlice.captureFrameVariants === undefined || nativeSlice.worldPositionScreenPoint === undefined) {
      reject(new Error("The native slice exposes no frame variant capture or world position screen point.")); return;
    }
    const captureFrameVariants = nativeSlice.captureFrameVariants, worldPositionScreenPoint = nativeSlice.worldPositionScreenPoint;
    const copies: { readonly copy: OffscreenCanvas; readonly frame: Promise<Omit<CapturedCastFrame, "pngDataUrl">> }[] = [];
    const playingActorsOf = (snapshot: NativeSliceSnapshot) => {
      const effects = snapshot.skillCast?.effects;
      return (effects && "lastCast" in effects ? effects.lastCast?.actors ?? [] : []).filter(actor => actor.status === "playing");
    };
    const actorIsDrawn = (snapshot: NativeSliceSnapshot, actorObject: string) =>
      playingActorsOf(snapshot).some(actor => actor.actorObject === actorObject && actor.particles.drawnFrames > 0);
    const momentIsReached = (moment: CastFrameMoment, snapshot: NativeSliceSnapshot) => {
      if (moment.kind === "no-cast") return true;
      const schedule = snapshot.skillCast?.animation.schedule;
      if (schedule?.status === "gap") throw new Error(`The cast has no schedule: ${schedule.reason}`);
      if (schedule?.status !== "scheduled") return false;
      if (moment.kind === "cast-start") return true;
      if (moment.kind === "cast-seconds") {
        return schedule.castSeconds >= moment.atLeastSeconds && (moment.drawnActorObject === null || actorIsDrawn(snapshot, moment.drawnActorObject));
      }
      return schedule.transitions.some(transition => transition.kind === "shot") && actorIsDrawn(snapshot, moment.drawnActorObject);
    };
    const encodePng = async (copy: OffscreenCanvas) => {
      const blob = await copy.convertToBlob({ type: "image/png" });
      return new Promise<string>((done, fail) => {
        const reader = new FileReader();
        reader.onload = () => done(String(reader.result)); reader.onerror = () => fail(reader.error);
        reader.readAsDataURL(blob);
      });
    };
    const copyCurrentFrame = (snapshot: NativeSliceSnapshot) => {
      const schedule = snapshot.skillCast?.animation.schedule, scheduled = schedule?.status === "scheduled" ? schedule : null;
      const width = canvas.clientWidth, height = canvas.clientHeight, copy = new OffscreenCanvas(width, height);
      copy.getContext("2d")!.drawImage(canvas, 0, 0, width, height);
      const shot = scheduled?.transitions.find(transition => transition.kind === "shot");
      const playingActors = playingActorsOf(snapshot), actorObjects = [...new Set(playingActors.map(actor => actor.actorObject))];
      const screenPointsOf = (actorObject: string) => playingActors.filter(actor => actor.actorObject === actorObject)
        .map(actor => worldPositionScreenPoint(actor.location[0], actor.location[1], actor.location[2]));
      const variantCaptures = captureFrameVariants([{ kind: "as-drawn" },
        ...actorObjects.map(actorObject => ({ kind: "skill-effect-actor-hidden" as const, actorObject }))]);
      const frame = { castSeconds: scheduled?.castSeconds ?? null, shotTransitionCastSeconds: shot?.atSeconds ?? null,
        camera: snapshot.camera ? { target: snapshot.camera.target, alpha: snapshot.camera.alpha, beta: snapshot.camera.beta, radius: snapshot.camera.radius } : null,
        canvasSize: { width, height } };
      const effectActors = actorObjects.map(actorObject => ({ actorObject, screenPoints: screenPointsOf(actorObject) }));
      const framePromise = variantCaptures.then(variants => ({ ...frame,
        effectActors: effectActors.map((actor, index) => ({ ...actor, pixelsDrawnByActor: variants[index + 1]!.pixelsDifferingFromFirst })) }));
      framePromise.catch(reject);
      copies.push({ copy, frame: framePromise });
    };
    const readEachFrame = () => {
      try {
        const snapshot = nativeSlice.snapshot();
        while (copies.length < moments.length && momentIsReached(moments[copies.length]!, snapshot)) copyCurrentFrame(snapshot);
        if (copies.length < moments.length) { requestAnimationFrame(readEachFrame); return; }
        Promise.all(copies.map(async ({ copy, frame }) => ({ ...await frame, pngDataUrl: await encodePng(copy) }))).then(resolve, reject);
      } catch (failure) { reject(failure); }
    };
    readEachFrame();
  }), moments);
}
