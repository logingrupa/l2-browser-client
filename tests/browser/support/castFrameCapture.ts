import type { Page } from "@playwright/test";

type NativeSliceSnapshot = ReturnType<NonNullable<Window["__nativeSlice"]>["snapshot"]>;

export type CastFrameMoment =
  | { readonly kind: "no-cast" }
  | { readonly kind: "cast-start" }
  | { readonly kind: "cast-seconds"; readonly atLeastSeconds: number }
  | { readonly kind: "shot-drawn"; readonly shotActorObject: string };

export interface ScreenPoint { readonly x: number; readonly y: number }

export interface EffectActorScreenPoint { readonly actorObject: string; readonly point: ScreenPoint | null }

export interface CameraPose { readonly target: readonly number[]; readonly alpha: number; readonly beta: number; readonly radius: number }

export interface CapturedCastFrame {
  readonly castSeconds: number | null;
  readonly shotTransitionCastSeconds: number | null;
  readonly effectActorScreenPoints: readonly EffectActorScreenPoint[];
  readonly camera: CameraPose | null;
  readonly canvasSize: { readonly width: number; readonly height: number };
  readonly pngDataUrl: string;
}

export interface ScreenBox { readonly left: number; readonly top: number; readonly width: number; readonly height: number }

export function screenBoxAround(point: ScreenPoint, halfExtent: number, canvasSize: CapturedCastFrame["canvasSize"]): ScreenBox {
  const left = Math.max(0, Math.round(point.x - halfExtent)), top = Math.max(0, Math.round(point.y - halfExtent));
  const right = Math.min(canvasSize.width, Math.round(point.x + halfExtent)), bottom = Math.min(canvasSize.height, Math.round(point.y + halfExtent));
  return { left, top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
}

export function pngBytesOf(frame: CapturedCastFrame): Buffer {
  const [, base64] = frame.pngDataUrl.split(",");
  if (base64 === undefined) throw new Error("The captured frame is not a base64 data URL.");
  return Buffer.from(base64, "base64");
}

export async function captureCastFrames(page: Page, moments: readonly CastFrameMoment[]): Promise<CapturedCastFrame[]> {
  return page.evaluate(moments => new Promise<CapturedCastFrame[]>((resolve, reject) => {
    const canvas = document.getElementById("canvas");
    if (!(canvas instanceof HTMLCanvasElement)) { reject(new Error("The world canvas #canvas is missing.")); return; }
    const copies: { readonly copy: OffscreenCanvas; readonly frame: Omit<CapturedCastFrame, "pngDataUrl"> }[] = [];
    const momentIsReached = (moment: CastFrameMoment, snapshot: NativeSliceSnapshot) => {
      if (moment.kind === "no-cast") return true;
      const schedule = snapshot.skillCast?.animation.schedule;
      if (schedule?.status === "gap") throw new Error(`The cast has no schedule: ${schedule.reason}`);
      if (schedule?.status !== "scheduled") return false;
      if (moment.kind === "cast-start") return true;
      if (moment.kind === "cast-seconds") return schedule.castSeconds >= moment.atLeastSeconds;
      const effects = snapshot.skillCast!.effects, actors = "lastCast" in effects ? effects.lastCast?.actors ?? [] : [];
      return schedule.transitions.some(transition => transition.kind === "shot")
        && actors.some(actor => actor.actorObject === moment.shotActorObject && actor.status === "playing" && actor.particles.drawnFrames > 0);
    };
    const copyCurrentFrame = (snapshot: NativeSliceSnapshot) => {
      const schedule = snapshot.skillCast?.animation.schedule, scheduled = schedule?.status === "scheduled" ? schedule : null;
      const effects = snapshot.skillCast?.effects, actors = effects && "lastCast" in effects ? effects.lastCast?.actors ?? [] : [];
      const width = canvas.clientWidth, height = canvas.clientHeight, copy = new OffscreenCanvas(width, height);
      copy.getContext("2d")!.drawImage(canvas, 0, 0, width, height);
      const shot = scheduled?.transitions.find(transition => transition.kind === "shot");
      copies.push({ copy, frame: { castSeconds: scheduled?.castSeconds ?? null, shotTransitionCastSeconds: shot?.atSeconds ?? null,
        effectActorScreenPoints: actors.filter(actor => actor.status === "playing").map(actor => ({ actorObject: actor.actorObject,
          point: window.__nativeSlice!.worldPositionScreenPoint!(actor.location[0], actor.location[1], actor.location[2]) })),
        camera: snapshot.camera ? { target: snapshot.camera.target, alpha: snapshot.camera.alpha, beta: snapshot.camera.beta, radius: snapshot.camera.radius } : null,
        canvasSize: { width, height } } });
    };
    const encodeCopies = async () => Promise.all(copies.map(async ({ copy, frame }) => {
      const blob = await copy.convertToBlob({ type: "image/png" });
      const pngDataUrl = await new Promise<string>((done, fail) => {
        const reader = new FileReader();
        reader.onload = () => done(String(reader.result)); reader.onerror = () => fail(reader.error);
        reader.readAsDataURL(blob);
      });
      return { ...frame, pngDataUrl };
    }));
    const readEachFrame = () => {
      try {
        const snapshot = window.__nativeSlice!.snapshot();
        while (copies.length < moments.length && momentIsReached(moments[copies.length]!, snapshot)) copyCurrentFrame(snapshot);
        if (copies.length < moments.length) { requestAnimationFrame(readEachFrame); return; }
        encodeCopies().then(resolve, reject);
      } catch (failure) { reject(failure); }
    };
    readEachFrame();
  }), moments);
}

export async function countChangedPixelsInBoxes(page: Page, baselinePngDataUrl: string, framePngDataUrl: string, boxes: readonly ScreenBox[],
  channelDifferenceTolerance: number): Promise<number[]> {
  return page.evaluate(async ({ baselinePngDataUrl, framePngDataUrl, boxes, channelDifferenceTolerance }) => {
    const pixelsOf = async (pngDataUrl: string) => {
      const bitmap = await createImageBitmap(await (await fetch(pngDataUrl)).blob());
      const decoded = new OffscreenCanvas(bitmap.width, bitmap.height), context = decoded.getContext("2d")!;
      context.drawImage(bitmap, 0, 0);
      return context;
    };
    const [baseline, frame] = await Promise.all([pixelsOf(baselinePngDataUrl), pixelsOf(framePngDataUrl)]);
    return boxes.map(box => {
      if (box.width === 0 || box.height === 0) return 0;
      const before = baseline.getImageData(box.left, box.top, box.width, box.height).data, after = frame.getImageData(box.left, box.top, box.width, box.height).data;
      let changed = 0;
      for (let offset = 0; offset < after.length; offset += 4) {
        const difference = Math.max(Math.abs(after[offset]! - before[offset]!), Math.abs(after[offset + 1]! - before[offset + 1]!), Math.abs(after[offset + 2]! - before[offset + 2]!));
        if (difference > channelDifferenceTolerance) changed += 1;
      }
      return changed;
    });
  }, { baselinePngDataUrl, framePngDataUrl, boxes, channelDifferenceTolerance });
}
