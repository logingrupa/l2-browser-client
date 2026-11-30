import { expect, test } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import { frameSecondsCap } from "../../src/runtime/frameSecondsCap";
import { desktopViewport, landscapePhone } from "./browserViewports";
import { captureCastFrames, pngBytesOf, type CapturedCastFrame, type CastFrameMoment } from "./support/castFrameCapture";
import {
  nativeVideoFramesAround, readNativePowerStrikeCaptureTimes, type NativePowerStrikeCaptureTimes, type NativeVideoFramesAround,
} from "./support/nativePowerStrikeCaptureTimes";
import {
  castPowerStrikeAtGreaterMusveren, initActorObject, openNativeWorldWithServedWeapon, shotActorObject, waitForServedWeaponUnderHandAnchor,
} from "./support/powerStrikeDispatchCast";
import { sandboxCastNoteTimeout, sandboxWorldReadyTimeout, withContext } from "./support/sandboxCastPicker";

const hardwareEvidenceDirectory = resolve("artifacts/skill-evidence/hardware");
const cameraPoseDigits = 4;

type CastMoment = Exclude<CastFrameMoment, { readonly kind: "no-cast" }>;

const castMoments: readonly { readonly name: string; readonly moment: CastMoment }[] = [
  { name: "cast-start", moment: { kind: "cast-start" } },
  { name: "cast-0.5s", moment: { kind: "cast-seconds", atLeastSeconds: .5, drawnActorObject: initActorObject } },
  { name: "shot", moment: { kind: "shot", drawnActorObject: shotActorObject } },
  { name: "cast-1.2s", moment: { kind: "cast-seconds", atLeastSeconds: 1.2, drawnActorObject: null } },
];

interface FrameRecord {
  readonly moment: string;
  readonly path: string;
  readonly castSeconds: number | null;
  readonly targetCastSeconds: number | null;
  readonly captureLagSeconds: number | null;
  readonly nativeVideo: NativeVideoFramesAround | null;
  readonly shotTransitionCastSeconds: number | null;
  readonly camera: CapturedCastFrame["camera"];
  readonly effectActors: CapturedCastFrame["effectActors"];
}

function writeFramePng(frame: CapturedCastFrame, moment: string, viewportName: string): string {
  const path = resolve(hardwareEvidenceDirectory, `power-strike-${moment}-${viewportName}.png`);
  writeFileSync(path, pngBytesOf(frame));
  return relative(process.cwd(), path).replaceAll("\\", "/");
}

function targetCastSecondsOf(moment: CastMoment, frame: CapturedCastFrame): number | null {
  if (moment.kind === "cast-start") return 0;
  return moment.kind === "cast-seconds" ? moment.atLeastSeconds : frame.shotTransitionCastSeconds;
}

function castFrameRecord(name: string, moment: CastMoment, frame: CapturedCastFrame, viewportName: string, nativeTimes: NativePowerStrikeCaptureTimes): FrameRecord {
  const targetCastSeconds = targetCastSecondsOf(moment, frame);
  return { moment: name, path: writeFramePng(frame, name, viewportName), castSeconds: frame.castSeconds, targetCastSeconds,
    captureLagSeconds: frame.castSeconds === null || targetCastSeconds === null ? null : frame.castSeconds - targetCastSeconds,
    nativeVideo: frame.castSeconds === null ? null : nativeVideoFramesAround(nativeTimes, nativeTimes.castStartMp4Seconds + frame.castSeconds),
    shotTransitionCastSeconds: frame.shotTransitionCastSeconds, camera: frame.camera, effectActors: frame.effectActors };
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
    castClock: "snapshot().skillCast.animation.schedule.castSeconds: the stage runner clock fed by the same capped frame seconds as the cast stages, read in the JS turn that copied the canvas",
    captureLag: { meaning: "castSeconds minus the target cast seconds of the moment: 0 at cast start, the 0.5 or 1.2 s mark, or the shot transition atSeconds", limitSeconds: frameSecondsCap,
      limitSource: "src/runtime/frameSecondsCap.ts, the cap on one frame step of the cast clock" },
    nativeReference: { video: nativeTimes.video, castStartMp4Seconds: nativeTimes.castStartMp4Seconds, shotMp4Seconds: nativeTimes.shotMp4Seconds,
      shotAfterCastStartSeconds: nativeTimes.shotMp4Seconds - nativeTimes.castStartMp4Seconds,
      castStartVideoFrames: nativeVideoFramesAround(nativeTimes, nativeTimes.castStartMp4Seconds),
      shotVideoFrames: nativeVideoFramesAround(nativeTimes, nativeTimes.shotMp4Seconds), media: nativeTimes.media,
      granularity: "the native video is variable frame rate on a 1 / nominalFps grid with dropped frames, so a paired time can fall between frames; previousFrameSeconds and nextFrameSeconds name the native frames that exist around it",
      source: nativeTimes.source, pairing: "nativeVideo.mp4Seconds = castStartMp4Seconds + castSeconds of the captured frame" },
    pixelMethod: "on the first scene render after each canvas copy, captureFrameVariants renders the frame into render targets as drawn and once per playing skill effect actor with that actor's meshes hidden; pixelsDrawnByActor counts the pixels whose RGBA bytes differ, so the pose and animation are identical in both renders and only that actor's particles differ",
    assertion: `pixelsDrawnByActor > 0 for ${initActorObject} at cast-0.5s and ${shotActorObject} at shot`,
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
        const [noCastFrame] = await captureCastFrames(page, [{ kind: "no-cast" }]);
        await castPowerStrikeAtGreaterMusveren(page);
        const castFrames = await captureCastFrames(page, castMoments.map(({ moment }) => moment));
        const records = castFrames.map((frame, index) => castFrameRecord(castMoments[index]!.name, castMoments[index]!.moment, frame, viewportName, nativeTimes));
        const frames: FrameRecord[] = [{ moment: "no-cast", path: writeFramePng(noCastFrame!, "no-cast", viewportName), castSeconds: null, targetCastSeconds: null,
          captureLagSeconds: null, nativeVideo: null, shotTransitionCastSeconds: null, camera: noCastFrame!.camera, effectActors: noCastFrame!.effectActors }, ...records];
        const reportPath = resolve(hardwareEvidenceDirectory, `power-strike-side-by-side-${viewportName}.json`);
        writeFileSync(reportPath, `${JSON.stringify(sideBySideReport(viewportName, nativeTimes, frames), null, 2)}\n`);
        test.info().annotations.push({ type: "power-strike-side-by-side", description: relative(process.cwd(), reportPath) });
        castMoments.forEach(({ name, moment }, index) => {
          const record = records[index]!;
          expect(record.captureLagSeconds, `${name} carries the cast clock and its target`).not.toBeNull();
          expect(record.captureLagSeconds!, `${name} is copied no earlier than its target`).toBeGreaterThanOrEqual(0);
          expect(record.captureLagSeconds!, `${name} is copied within one capped frame step of its target`).toBeLessThanOrEqual(frameSecondsCap);
          if (!("drawnActorObject" in moment) || moment.drawnActorObject === null) return;
          expectSameCameraPose(noCastFrame!, castFrames[index]!);
          const actor = record.effectActors.find(candidate => candidate.actorObject === moment.drawnActorObject);
          expect(actor?.pixelsDrawnByActor ?? null, `${name} has ${moment.drawnActorObject} playing`).not.toBeNull();
          expect(actor!.pixelsDrawnByActor, `${name} draws pixels of ${moment.drawnActorObject}`).toBeGreaterThan(0);
        });
        expect(pageErrors).toEqual([]);
      });
    });
  }
});
