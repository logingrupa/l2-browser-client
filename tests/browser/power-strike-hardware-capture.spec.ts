import { expect, test } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import { desktopViewport, landscapePhone } from "./browserViewports";
import { castAndCaptureHeldFrames, captureNoCastFrame, pngBytesOf, type CapturedCastFrame, type CastFrameMoment } from "./support/castFrameCapture";
import {
  nativeVideoFramesAround, readNativePowerStrikeCaptureTimes, type NativePowerStrikeCaptureTimes, type NativeVideoFramesAround,
} from "./support/nativePowerStrikeCaptureTimes";
import {
  initActorObject, openNativeWorldWithServedWeapon, powerStrikeAtGreaterMusveren, shotActorObject, waitForServedWeaponUnderHandAnchor,
} from "./support/powerStrikeDispatchCast";
import { sandboxCastNoteTimeout, sandboxWorldReadyTimeout, withContext } from "./support/sandboxCastPicker";

const hardwareEvidenceDirectory = resolve("artifacts/skill-evidence/hardware");
const cameraPoseDigits = 4;
const heldCastClockDigits = 9;

const castMoments: readonly { readonly name: string; readonly moment: CastFrameMoment }[] = [
  { name: "cast-start", moment: { kind: "cast-seconds", castSeconds: 0, drawnActorObject: null } },
  { name: "cast-0.5s", moment: { kind: "cast-seconds", castSeconds: .5, drawnActorObject: initActorObject } },
  { name: "shot", moment: { kind: "shot", drawnActorObject: shotActorObject } },
  { name: "cast-1.2s", moment: { kind: "cast-seconds", castSeconds: 1.2, drawnActorObject: null } },
];

interface FrameRecord {
  readonly moment: string;
  readonly path: string;
  readonly castSeconds: number | null;
  readonly targetCastSeconds: number | null;
  readonly captureLagSeconds: number | null;
  readonly nativeVideo: NativeVideoFramesAround | null;
  readonly shotTransitionCastSeconds: number | null;
  readonly framesHeldBeforeDrawn: number | null;
  readonly camera: CapturedCastFrame["camera"];
  readonly heldEffectActors: CapturedCastFrame["heldEffectActors"];
  readonly effectActors: CapturedCastFrame["effectActors"];
}

function writeFramePng(frame: CapturedCastFrame, moment: string, viewportName: string): string {
  const path = resolve(hardwareEvidenceDirectory, `power-strike-${moment}-${viewportName}.png`);
  writeFileSync(path, pngBytesOf(frame));
  return relative(process.cwd(), path).replaceAll("\\", "/");
}

function targetCastSecondsOf(moment: CastFrameMoment, frame: CapturedCastFrame): number | null {
  return moment.kind === "cast-seconds" ? moment.castSeconds : frame.shotTransitionCastSeconds;
}

function castFrameRecord(name: string, moment: CastFrameMoment, frame: CapturedCastFrame, viewportName: string, nativeTimes: NativePowerStrikeCaptureTimes): FrameRecord {
  const targetCastSeconds = targetCastSecondsOf(moment, frame);
  return { moment: name, path: writeFramePng(frame, name, viewportName), castSeconds: frame.castSeconds, targetCastSeconds,
    captureLagSeconds: frame.castSeconds === null || targetCastSeconds === null ? null : frame.castSeconds - targetCastSeconds,
    nativeVideo: frame.castSeconds === null ? null : nativeVideoFramesAround(nativeTimes, nativeTimes.castStartMp4Seconds + frame.castSeconds),
    shotTransitionCastSeconds: frame.shotTransitionCastSeconds, framesHeldBeforeDrawn: frame.framesHeldBeforeDrawn, camera: frame.camera,
    heldEffectActors: frame.heldEffectActors, effectActors: frame.effectActors };
}

function expectSameCameraPose(noCastFrame: CapturedCastFrame, frame: CapturedCastFrame) {
  const [before, after] = [noCastFrame.camera, frame.camera];
  expect(before).not.toBeNull(); expect(after).not.toBeNull();
  for (const field of ["alpha", "beta", "radius"] as const) expect(after![field]).toBeCloseTo(before![field], cameraPoseDigits);
  after!.target.forEach((component, axis) => expect(component).toBeCloseTo(before!.target[axis]!, cameraPoseDigits));
}

function sideBySideReport(viewportName: string, nativeTimes: NativePowerStrikeCaptureTimes, frames: readonly FrameRecord[]) {
  return {
    viewport: viewportName,
    castClock: "the stage runner castSeconds of the rendered frame; __nativeSlice.holdCastClock steps the cast clock exactly onto each moment's target and holds the caster, the Musveren and every cast stage, effect actor and particle there until the frame is copied, measured and released; ambient clocks (time of day, fog, sky, flames) keep wall time",
    captureLag: { meaning: "castSeconds minus the target cast seconds of the moment: 0 at cast start, the 0.5 or 1.2 s mark, or the shot transition atSeconds", expectedSeconds: 0,
      source: "src/animation/skillCastClockStop.ts clamps the last frame step onto the target and steps 0 while the stop holds" },
    framesHeldBeforeDrawn: "frames rendered at the held target before the named effect actor was playing with every visible particle mesh material-ready (an actor with no live particle draws nothing and is copied as is); a cold load of the effect bundle and actor playback and the first shader compile show here, while the live client draws that latency late",
    heldEffectActors: "per frame, each spawned skill effect actor of the cast with its status, LifeSpan remaining seconds and, while playing, each visible particle mesh with its drawn instance count and the world-space extent of its instances",
    frameCopy: "drawImage of the world canvas inside engine.onEndFrameObservable of the held frame, after the WebGPU submit and before presentation",
    nativeReference: { video: nativeTimes.video, castStartMp4Seconds: nativeTimes.castStartMp4Seconds, shotMp4Seconds: nativeTimes.shotMp4Seconds,
      shotAfterCastStartSeconds: nativeTimes.shotMp4Seconds - nativeTimes.castStartMp4Seconds,
      castStartVideoFrames: nativeVideoFramesAround(nativeTimes, nativeTimes.castStartMp4Seconds),
      shotVideoFrames: nativeVideoFramesAround(nativeTimes, nativeTimes.shotMp4Seconds), media: nativeTimes.media,
      granularity: "the native video is variable frame rate on a 1 / nominalFps grid with dropped frames, so a paired time can fall between frames; previousFrameSeconds and nextFrameSeconds name the native frames that exist around it",
      source: nativeTimes.source, pairing: "nativeVideo.mp4Seconds = castStartMp4Seconds + castSeconds of the captured frame" },
    pixelMethod: "with the cast clock still held after each copy, captureFrameVariants renders the frame into render targets as drawn and once per playing skill effect actor with that actor's meshes hidden; pixelsDrawnByActor counts the pixels whose RGBA bytes differ, so the pose, animation and particles are those of the copied frame in both renders and only that actor's particles differ",
    assertion: `captureLagSeconds 0; ${initActorObject} at cast-0.5s and ${shotActorObject} at shot are playing, and pixelsDrawnByActor > 0 wherever heldEffectActors shows them with live particles`,
    frames,
  };
}

test.describe("Power Strike frames on the hardware adapter paired with the native cast.mp4", () => {
  test.skip(process.env.WORLD_HARDWARE_TEST !== "1", "runs only with WORLD_HARDWARE_TEST=1 on the GTX 1060; SwiftShader frames are not evidence");
  test.skip(process.env.NATIVE_STORE_ROOT !== undefined, "run without NATIVE_STORE_ROOT so /l2 serves the shared store that holds skill 3 level 1");
  test.beforeAll(() => { mkdirSync(hardwareEvidenceDirectory, { recursive: true }); });

  for (const [label, contextOptions, viewportName] of [
    ["1440 x 900", { viewport: desktopViewport }, "1440x900"],
    ["932 x 430 on a landscape touch phone", landscapePhone, "932x430"],
  ] as const) {
    test(`captures the no-cast, cast start, 0.5 s, shot and 1.2 s frames on the cast clock with drawn particles at ${label}`, async ({ browser }) => {
      test.setTimeout(sandboxWorldReadyTimeout + sandboxCastNoteTimeout * 3);
      const nativeTimes = readNativePowerStrikeCaptureTimes();
      await withContext(browser, contextOptions, async page => {
        const pageErrors = await openNativeWorldWithServedWeapon(page);
        await waitForServedWeaponUnderHandAnchor(page, sandboxCastNoteTimeout);
        const noCastFrame = await captureNoCastFrame(page);
        const castFrames = await castAndCaptureHeldFrames(page, powerStrikeAtGreaterMusveren, castMoments.map(({ moment }) => moment));
        const records = castFrames.map((frame, index) => castFrameRecord(castMoments[index]!.name, castMoments[index]!.moment, frame, viewportName, nativeTimes));
        const frames: FrameRecord[] = [{ moment: "no-cast", path: writeFramePng(noCastFrame, "no-cast", viewportName), castSeconds: null, targetCastSeconds: null,
          captureLagSeconds: null, nativeVideo: null, shotTransitionCastSeconds: null, framesHeldBeforeDrawn: null, camera: noCastFrame.camera,
          heldEffectActors: noCastFrame.heldEffectActors, effectActors: noCastFrame.effectActors }, ...records];
        const reportPath = resolve(hardwareEvidenceDirectory, `power-strike-side-by-side-${viewportName}.json`);
        writeFileSync(reportPath, `${JSON.stringify(sideBySideReport(viewportName, nativeTimes, frames), null, 2)}\n`);
        test.info().annotations.push({ type: "power-strike-side-by-side", description: relative(process.cwd(), reportPath) });
        castMoments.forEach(({ name, moment }, index) => {
          const record = records[index]!;
          expect(record.captureLagSeconds, `${name} carries the cast clock and its target`).not.toBeNull();
          expect(record.captureLagSeconds!, `${name} is copied on the frame held at its target`).toBeCloseTo(0, heldCastClockDigits);
          if (moment.drawnActorObject === null) return;
          expectSameCameraPose(noCastFrame, castFrames[index]!);
          const heldActor = record.heldEffectActors.find(candidate => candidate.actorObject === moment.drawnActorObject && candidate.status === "playing");
          expect(heldActor, `${name} holds ${moment.drawnActorObject} playing`).toBeDefined();
          if (heldActor!.liveParticles === 0) {
            test.info().annotations.push({ type: "no-live-particles", description: `${moment.drawnActorObject} simulates no live particle at ${name} (${viewportName})` });
            return;
          }
          const actor = record.effectActors.find(candidate => candidate.actorObject === moment.drawnActorObject);
          expect(actor?.pixelsDrawnByActor ?? null, `${name} has ${moment.drawnActorObject} playing`).not.toBeNull();
          expect(actor!.pixelsDrawnByActor, `${name} draws pixels of ${moment.drawnActorObject}`).toBeGreaterThan(0);
        });
        expect(pageErrors).toEqual([]);
      });
    });
  }
});
