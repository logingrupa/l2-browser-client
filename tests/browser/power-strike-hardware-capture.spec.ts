import { expect, test } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import { desktopViewport, landscapePhone } from "./browserViewports";
import { castAndCaptureHeldFrames, captureNoCastFrame, pngBytesOf, type CapturedCastFrame, type CastFrameMoment } from "./support/castFrameCapture";
import {
  nativeVideoFramesAround, readNativePowerStrikeCaptureTimes, type NativePowerStrikeCaptureTimes, type NativeVideoFramesAround,
} from "./support/nativePowerStrikeCaptureTimes";
import {
  initActorObject, openNativeWorldWithServedWeapon, powerStrikeAt, shotActorObject, waitForServedWeaponUnderHandAnchor,
} from "./support/powerStrikeDispatchCast";
import { sandboxCastNoteTimeout, sandboxWorldReadyTimeout, withContext } from "./support/sandboxCastPicker";

const hardwareEvidenceDirectory = resolve("artifacts/skill-evidence/hardware");
const cameraPoseDigits = 4;
const heldCastClockDigits = 9;

interface CastMoment {
  readonly name: string;
  readonly moment: CastFrameMoment;
  readonly liveParticlesRequired: boolean;
}

const castMoments: readonly CastMoment[] = [
  { name: "cast-start", moment: { kind: "cast-seconds", castSeconds: 0, drawnActorObject: null }, liveParticlesRequired: false },
  { name: "cast-0.5s", moment: { kind: "cast-seconds", castSeconds: .5, drawnActorObject: initActorObject }, liveParticlesRequired: true },
  { name: "shot", moment: { kind: "shot", drawnActorObject: shotActorObject }, liveParticlesRequired: false },
  { name: "cast-1.2s", moment: { kind: "cast-seconds", castSeconds: 1.2, drawnActorObject: null }, liveParticlesRequired: false },
];

interface FrameRecord {
  readonly moment: string;
  readonly path: string;
  readonly castSeconds: number | null;
  readonly targetCastSeconds: number | null;
  readonly captureLagSeconds: number | null;
  readonly nativeVideo: NativeVideoFramesAround | null;
  readonly shotTransitionCastSeconds: number | null;
  readonly shotPastNotifyCastSeconds: number | null;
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
  if (moment.kind === "cast-seconds") return moment.castSeconds;
  return frame.shotTransitionCastSeconds === null || frame.shotPastNotifyCastSeconds === null ? null
    : frame.shotTransitionCastSeconds - frame.shotPastNotifyCastSeconds;
}

function castFrameRecord(name: string, moment: CastFrameMoment, frame: CapturedCastFrame, viewportName: string, nativeTimes: NativePowerStrikeCaptureTimes): FrameRecord {
  const targetCastSeconds = targetCastSecondsOf(moment, frame);
  return { moment: name, path: writeFramePng(frame, name, viewportName), castSeconds: frame.castSeconds, targetCastSeconds,
    captureLagSeconds: frame.castSeconds === null || targetCastSeconds === null ? null : frame.castSeconds - targetCastSeconds,
    nativeVideo: frame.castSeconds === null ? null : nativeVideoFramesAround(nativeTimes, nativeTimes.castStartMp4Seconds + frame.castSeconds),
    shotTransitionCastSeconds: frame.shotTransitionCastSeconds, shotPastNotifyCastSeconds: frame.shotPastNotifyCastSeconds, framesHeldBeforeDrawn: frame.framesHeldBeforeDrawn, camera: frame.camera,
    heldEffectActors: frame.heldEffectActors, effectActors: frame.effectActors };
}

function expectSameCameraPose(noCastFrame: CapturedCastFrame, frame: CapturedCastFrame) {
  const [before, after] = [noCastFrame.camera, frame.camera];
  expect(before).not.toBeNull(); expect(after).not.toBeNull();
  for (const field of ["alpha", "beta", "radius"] as const) expect(after![field]).toBeCloseTo(before![field], cameraPoseDigits);
  after!.target.forEach((component, axis) => expect(component).toBeCloseTo(before!.target[axis]!, cameraPoseDigits));
}

function effectActorFirstDrawsOf(records: readonly FrameRecord[]) {
  return (records.at(-1)?.heldEffectActors ?? []).map(actor => ({ actorObject: actor.actorObject, stage: actor.stage, playbackLoad: actor.playbackLoad,
    playbackAttachedAfterSeconds: actor.playbackAttachedAfterSeconds, playbackGaps: actor.playbackGaps, stageCastSeconds: actor.stageCastSeconds,
    firstDrawnCastSeconds: actor.firstDraw?.castSeconds ?? null, firstDrawCastClockStepSeconds: actor.firstDraw?.castClockStepSeconds ?? null,
    firstDrawLatencySeconds: actor.firstDraw === null || actor.stageCastSeconds === null ? null : actor.firstDraw.castSeconds - actor.stageCastSeconds }));
}

function sideBySideReport(viewportName: string, nativeTimes: NativePowerStrikeCaptureTimes, frames: readonly FrameRecord[], records: readonly FrameRecord[]) {
  return {
    viewport: viewportName,
    warmUpCast: "one Power Strike cast at the Greater Musveren runs to its end before the captured cast, so the skill effect bundle and every placed dispatch actor playback are prepared with their particle materials compiled; the captured cast is the second and spawns each actor's prepared playback on its stage frame",
    effectActorFirstDraws: { meaning: "per skill effect actor of the captured cast: how its playback was loaded (prepared, or cold with the skill-effect-cold-load-latency gap), the cast seconds it waited between its stage and the attach of its playback (above 0 adds the skill-effect-playback-late-attach gap), the cast seconds of its stage, the cast seconds of the first frame on which it had visible particle meshes that were all material-ready, the cast clock step of that frame, and the stage to first draw difference",
      castClockStep: "a playback simulates its first particles on the first frame whose cast clock step is above 0, and a moment held at the stage time steps 0, so a firstDrawLatencySeconds no larger than firstDrawCastClockStepSeconds is a draw on the first stepped frame after the stage; the first frame after a held moment steps by its own wall frame time, capped at the next stop and the frame step cap, so that step is frame time and not effect lag",
      actors: effectActorFirstDrawsOf(records) },
    castClock: "the stage runner castSeconds of the rendered frame; __nativeSlice.holdCastClock steps the cast clock exactly onto each moment's target and holds the caster, the Musveren and every cast stage, effect actor and particle there until the frame is copied, measured and released; ambient clocks (time of day, fog, sky, flames) and skill stage sound voices, which start when their stage fires, keep wall time",
    captureLag: { meaning: "castSeconds minus the target cast seconds of the moment: the cast start, the 0.5 or 1.2 s mark, or for the shot the cast time at which the caster clip reaches the AttackShot notify, so the shot lag is (shot transition clipSeconds - notifyClipSeconds) / playRate", expectedSeconds: 0,
      source: "src/animation/skillCastClockStop.ts clamps the last frame step onto the target cast seconds, or onto the next AttackShot notify through the stage runner castSecondsUntilNextShot, and steps 0 while the stop holds" },
    framesHeldBeforeDrawn: "frames rendered at this moment's own held stop before the named effect actor was playing with every visible particle mesh material-ready; loading that finished during an earlier moment's hold, its PNG encode or the run-up to this stop is not counted, so this is a lower bound of the cold load of the effect bundle, actor playback and first shader compile",
    heldEffectActors: "per frame, each spawned skill effect actor of the cast with its status, LifeSpan remaining seconds and, while playing, each visible particle mesh with its drawn instance count and the world-space extent of its instances",
    frameCopy: "drawImage of the world canvas inside engine.onEndFrameObservable of the held frame, after the WebGPU submit and before presentation",
    nativeReference: { video: nativeTimes.video, castStartMp4Seconds: nativeTimes.castStartMp4Seconds, shotMp4Seconds: nativeTimes.shotMp4Seconds,
      shotAfterCastStartSeconds: nativeTimes.shotMp4Seconds - nativeTimes.castStartMp4Seconds,
      castStartVideoFrames: nativeVideoFramesAround(nativeTimes, nativeTimes.castStartMp4Seconds),
      shotVideoFrames: nativeVideoFramesAround(nativeTimes, nativeTimes.shotMp4Seconds), media: nativeTimes.media,
      granularity: "the native video is variable frame rate on a 1 / nominalFps grid with dropped frames, so a paired time can fall between frames; previousFrameSeconds and nextFrameSeconds name the native frames that exist around it",
      source: nativeTimes.source, pairing: "nativeVideo.mp4Seconds = castStartMp4Seconds + castSeconds of the captured frame" },
    pixelMethod: "with the cast clock still held after each copy, captureFrameVariants renders the frame into render targets as drawn and once per playing skill effect actor with that actor's meshes hidden; pixelsDrawnByActor counts the pixels whose RGBA bytes differ, so the pose, animation and particles are those of the copied frame in both renders and only that actor's particles differ",
    assertion: `captureLagSeconds 0; each named actor of the captured cast plays its prepared playback, attached 0 cast seconds after its stage; ${initActorObject} at cast-0.5s is playing with live particles and pixelsDrawnByActor > 0; ${shotActorObject} at shot is playing, with pixelsDrawnByActor > 0 when heldEffectActors shows it with live particles`,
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
    test(`captures the no-cast frame, then after one warm-up cast the cast start, 0.5 s, shot and 1.2 s frames on the cast clock with drawn particles at ${label}`, async ({ browser }) => {
      test.setTimeout(sandboxWorldReadyTimeout + sandboxCastNoteTimeout * 4);
      const nativeTimes = readNativePowerStrikeCaptureTimes();
      await withContext(browser, contextOptions, async page => {
        const { pageErrors, greaterMusverenEntityId } = await openNativeWorldWithServedWeapon(page);
        await waitForServedWeaponUnderHandAnchor(page, sandboxCastNoteTimeout);
        const noCastFrame = await captureNoCastFrame(page);
        const castFrames = await castAndCaptureHeldFrames(page, powerStrikeAt(greaterMusverenEntityId), castMoments.map(({ moment }) => moment));
        const records = castFrames.map((frame, index) => castFrameRecord(castMoments[index]!.name, castMoments[index]!.moment, frame, viewportName, nativeTimes));
        const frames: FrameRecord[] = [{ moment: "no-cast", path: writeFramePng(noCastFrame, "no-cast", viewportName), castSeconds: null, targetCastSeconds: null,
          captureLagSeconds: null, nativeVideo: null, shotTransitionCastSeconds: null, shotPastNotifyCastSeconds: null, framesHeldBeforeDrawn: null, camera: noCastFrame.camera,
          heldEffectActors: noCastFrame.heldEffectActors, effectActors: noCastFrame.effectActors }, ...records];
        const reportPath = resolve(hardwareEvidenceDirectory, `power-strike-side-by-side-${viewportName}.json`);
        writeFileSync(reportPath, `${JSON.stringify(sideBySideReport(viewportName, nativeTimes, frames, records), null, 2)}\n`);
        test.info().annotations.push({ type: "power-strike-side-by-side", description: relative(process.cwd(), reportPath) });
        castMoments.forEach(({ name, moment, liveParticlesRequired }, index) => {
          const record = records[index]!;
          expect(record.captureLagSeconds, `${name} carries the cast clock and its target`).not.toBeNull();
          expect(record.captureLagSeconds!, `${name} is copied on the frame held at its target`).toBeCloseTo(0, heldCastClockDigits);
          if (moment.drawnActorObject === null) return;
          expectSameCameraPose(noCastFrame, castFrames[index]!);
          const heldActor = record.heldEffectActors.find(candidate => candidate.actorObject === moment.drawnActorObject && candidate.status === "playing");
          expect(heldActor, `${name} holds ${moment.drawnActorObject} playing`).toBeDefined();
          expect(heldActor!.playbackLoad, `${name} spawns ${moment.drawnActorObject} with the playback the warm-up cast prepared`).toBe("prepared");
          expect(heldActor!.playbackAttachedAfterSeconds, `${name} attaches the prepared ${moment.drawnActorObject} playback on its stage frame`).toBe(0);
          if (!liveParticlesRequired && heldActor!.liveParticles === 0) {
            test.info().annotations.push({ type: "no-live-particles", description: `${moment.drawnActorObject} simulates no live particle at ${name} (${viewportName})` });
            return;
          }
          expect(heldActor!.liveParticles, `${name} holds ${moment.drawnActorObject} with live particles`).toBeGreaterThan(0);
          const actor = record.effectActors.find(candidate => candidate.actorObject === moment.drawnActorObject);
          expect(actor?.pixelsDrawnByActor ?? null, `${name} has ${moment.drawnActorObject} playing`).not.toBeNull();
          expect(actor!.pixelsDrawnByActor, `${name} draws pixels of ${moment.drawnActorObject}`).toBeGreaterThan(0);
        });
        expect(pageErrors).toEqual([]);
      });
    });
  }
});
