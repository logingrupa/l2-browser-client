import { expect, test, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import { desktopViewport, landscapePhone } from "./browserViewports";
import {
  captureCastFrames, countChangedPixelsInBoxes, pngBytesOf, screenBoxAround, type CapturedCastFrame, type CastFrameMoment, type ScreenBox,
} from "./support/castFrameCapture";
import { readNativePowerStrikeCaptureTimes, type NativePowerStrikeCaptureTimes } from "./support/nativePowerStrikeCaptureTimes";
import {
  castPowerStrikeAtGreaterMusveren, initActorObject, openNativeWorldWithServedWeapon, shotActorObject, waitForServedWeaponUnderHandAnchor,
} from "./support/powerStrikeDispatchCast";
import { sandboxCastNoteTimeout, sandboxWorldReadyTimeout, withContext } from "./support/sandboxCastPicker";

const hardwareEvidenceDirectory = resolve("artifacts/skill-evidence/hardware");
const cameraPoseDigits = 4;

const evidenceThreshold = {
  origin: "evidence threshold for this hardware capture, chosen so the owner can judge it against the recorded counts; not a Lineage II value",
  channelDifferenceTolerance: 32,
  boxHalfExtentShareOfCanvasHeight: .08,
  minimumChangedPixelShareOfBox: .01,
} as const;

interface CastMoment { readonly name: string; readonly moment: CastFrameMoment; readonly assertedActorObject: string | null }

const castMoments: readonly CastMoment[] = [
  { name: "cast-start", moment: { kind: "cast-start" }, assertedActorObject: null },
  { name: "cast-0.5s", moment: { kind: "cast-seconds", atLeastSeconds: .5 }, assertedActorObject: initActorObject },
  { name: "shot", moment: { kind: "shot-drawn", shotActorObject }, assertedActorObject: shotActorObject },
  { name: "cast-1.2s", moment: { kind: "cast-seconds", atLeastSeconds: 1.2 }, assertedActorObject: null },
];

interface EffectRegion {
  readonly actorObject: string;
  readonly screenPoint: { readonly x: number; readonly y: number } | null;
  readonly box: ScreenBox | null;
  readonly boxPixels: number;
  readonly changedPixels: number | null;
  readonly minimumChangedPixels: number;
}

interface FrameRecord {
  readonly moment: string;
  readonly path: string;
  readonly castSeconds: number | null;
  readonly nativeMp4Seconds: number | null;
  readonly shotTransitionCastSeconds: number | null;
  readonly camera: CapturedCastFrame["camera"];
  readonly effectRegions: readonly EffectRegion[];
}

function writeFramePng(frame: CapturedCastFrame, moment: string, viewportName: string): string {
  const path = resolve(hardwareEvidenceDirectory, `power-strike-${moment}-${viewportName}.png`);
  writeFileSync(path, pngBytesOf(frame));
  return relative(process.cwd(), path).replaceAll("\\", "/");
}

async function effectRegionsOf(page: Page, noCastFrame: CapturedCastFrame, frame: CapturedCastFrame): Promise<EffectRegion[]> {
  const halfExtent = frame.canvasSize.height * evidenceThreshold.boxHalfExtentShareOfCanvasHeight;
  const located = frame.effectActorScreenPoints.map(({ actorObject, point }) => ({ actorObject, point, box: point === null ? null : screenBoxAround(point, halfExtent, frame.canvasSize) }));
  const boxes = located.flatMap(region => region.box === null ? [] : [region.box]);
  const counts = await countChangedPixelsInBoxes(page, noCastFrame.pngDataUrl, frame.pngDataUrl, boxes, evidenceThreshold.channelDifferenceTolerance);
  let countIndex = 0;
  return located.map(({ actorObject, point, box }) => {
    const boxPixels = box === null ? 0 : box.width * box.height;
    return { actorObject, screenPoint: point, box, boxPixels, changedPixels: box === null ? null : counts[countIndex++]!,
      minimumChangedPixels: Math.ceil(boxPixels * evidenceThreshold.minimumChangedPixelShareOfBox) };
  });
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
    nativeReference: { video: nativeTimes.video, castStartMp4Seconds: nativeTimes.castStartMp4Seconds, shotMp4Seconds: nativeTimes.shotMp4Seconds,
      shotAfterCastStartSeconds: nativeTimes.shotMp4Seconds - nativeTimes.castStartMp4Seconds, source: nativeTimes.source,
      pairing: "nativeMp4Seconds = castStartMp4Seconds + castSeconds of the captured frame" },
    pixelMethod: "canvas readback in the page, decoded PNGs compared per pixel against the no-cast frame of the same camera pose; a pixel is changed when its largest RGB channel difference exceeds channelDifferenceTolerance",
    evidenceThreshold,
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
    test(`captures the no-cast, cast start, 0.5 s, shot and 1.2 s frames on the cast clock with visible particles at ${label}`, async ({ browser }) => {
      test.setTimeout(sandboxWorldReadyTimeout + sandboxCastNoteTimeout * 3);
      const nativeTimes = readNativePowerStrikeCaptureTimes();
      await withContext(browser, contextOptions, async page => {
        const pageErrors = await openNativeWorldWithServedWeapon(page);
        await waitForServedWeaponUnderHandAnchor(page, sandboxCastNoteTimeout);
        const [noCastFrame] = await captureCastFrames(page, [{ kind: "no-cast" }]);
        await castPowerStrikeAtGreaterMusveren(page);
        const castFrames = await captureCastFrames(page, castMoments.map(({ moment }) => moment));
        const frames: FrameRecord[] = [{ moment: "no-cast", path: writeFramePng(noCastFrame!, "no-cast", viewportName), castSeconds: null, nativeMp4Seconds: null,
          shotTransitionCastSeconds: null, camera: noCastFrame!.camera, effectRegions: [] }];
        for (const [index, frame] of castFrames.entries()) {
          const { name } = castMoments[index]!;
          frames.push({ moment: name, path: writeFramePng(frame, name, viewportName), castSeconds: frame.castSeconds,
            nativeMp4Seconds: frame.castSeconds === null ? null : nativeTimes.castStartMp4Seconds + frame.castSeconds,
            shotTransitionCastSeconds: frame.shotTransitionCastSeconds, camera: frame.camera, effectRegions: await effectRegionsOf(page, noCastFrame!, frame) });
        }
        const reportPath = resolve(hardwareEvidenceDirectory, `power-strike-side-by-side-${viewportName}.json`);
        writeFileSync(reportPath, `${JSON.stringify(sideBySideReport(viewportName, nativeTimes, frames), null, 2)}\n`);
        test.info().annotations.push({ type: "power-strike-side-by-side", description: relative(process.cwd(), reportPath) });
        castMoments.forEach(({ name, assertedActorObject }, index) => {
          const record = frames[index + 1]!;
          expect(record.castSeconds, `${name} carries the cast clock`).not.toBeNull();
          if (assertedActorObject === null) return;
          expectSameCameraPose(noCastFrame!, castFrames[index]!);
          const region = record.effectRegions.find(candidate => candidate.actorObject === assertedActorObject);
          expect(region?.changedPixels ?? null, `${name} projects ${assertedActorObject} onto the canvas`).not.toBeNull();
          expect(region!.changedPixels!, `${name} changes pixels around ${assertedActorObject}`).toBeGreaterThan(region!.minimumChangedPixels);
        });
        expect(pageErrors).toEqual([]);
      });
    });
  }
});
