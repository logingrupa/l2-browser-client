import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const nativePowerStrikeCaptureDirectory = "C:/laragon/l2b-orchestration/rea-in/20261129-power-strike-cast-pc1";

export interface NativeVideoFramesAround {
  readonly mp4Seconds: number;
  readonly previousFrameSeconds: number | null;
  readonly nextFrameSeconds: number | null;
}

export interface NativePowerStrikeCaptureTimes {
  readonly video: string;
  readonly castStartMp4Seconds: number;
  readonly shotMp4Seconds: number;
  readonly videoFrameSeconds: readonly number[];
  readonly media: { readonly nominalFps: number; readonly averageFps: string; readonly videoFrames: number; readonly alignment: string };
  readonly source: {
    readonly firstFrameUtcMs: number;
    readonly castStartUtcMs: number;
    readonly shotUtcMs: number;
    readonly fields: readonly string[];
    readonly units: string;
  };
}

interface CaptureEventRecord { readonly utcMs: number; readonly kind: string }

interface CaptureMedia {
  readonly video: string;
  readonly firstFrameUtcMs: number;
  readonly nominalFps: number;
  readonly averageFps: string;
  readonly videoFrames: number;
  readonly alignment: string;
}

function readCaptureEvents(eventsPath: string): readonly CaptureEventRecord[] {
  return readFileSync(eventsPath, "utf8").split(/\r?\n/).filter(line => line.trim() !== "").map((line, index) => {
    const record: unknown = JSON.parse(line);
    if (typeof record !== "object" || record === null) throw new Error(`${eventsPath} line ${index + 1} is not an object.`);
    const { utcMs, kind } = record as Record<string, unknown>;
    if (typeof utcMs !== "number" || typeof kind !== "string") throw new Error(`${eventsPath} line ${index + 1} has no numeric utcMs and string kind.`);
    return { utcMs, kind };
  });
}

function singleEventUtcMs(events: readonly CaptureEventRecord[], kind: string): number {
  const matching = events.filter(event => event.kind === kind);
  if (matching.length !== 1) throw new Error(`The native capture holds ${matching.length} "${kind}" events, expected exactly one.`);
  return matching[0]!.utcMs;
}

function readCaptureMedia(q8Path: string): CaptureMedia {
  const document: unknown = JSON.parse(readFileSync(q8Path, "utf8"));
  const media = typeof document === "object" && document !== null ? (document as { media?: unknown }).media : undefined;
  const { video, firstFrameUtcMs, nominalFps, averageFps, videoFrames, alignment } = (typeof media === "object" && media !== null ? media : {}) as Record<string, unknown>;
  if (typeof video !== "string" || typeof firstFrameUtcMs !== "number" || typeof nominalFps !== "number" || typeof averageFps !== "string"
    || typeof videoFrames !== "number" || typeof alignment !== "string") {
    throw new Error(`${q8Path} media lacks video, firstFrameUtcMs, nominalFps, averageFps, videoFrames or alignment.`);
  }
  return { video, firstFrameUtcMs, nominalFps, averageFps, videoFrames, alignment };
}

function readVideoFrameSeconds(videoPath: string, expectedFrames: number): number[] {
  let output: string;
  try {
    output = execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "frame=pts_time", "-of", "csv=p=0", videoPath], { encoding: "utf8" });
  } catch (failure) {
    throw new Error(`ffprobe on PATH must list the frame times of ${videoPath}: ${failure instanceof Error ? failure.message : String(failure)}`);
  }
  const frameSeconds = output.split(/\r?\n/).filter(line => line.trim() !== "").map(line => Number(line.split(",")[0]));
  if (frameSeconds.length !== expectedFrames || frameSeconds.some(seconds => !Number.isFinite(seconds))) {
    throw new Error(`ffprobe listed ${frameSeconds.length} frame times for ${videoPath}, expected ${expectedFrames} finite values.`);
  }
  if (frameSeconds[0] !== 0) throw new Error(`The first frame of ${videoPath} is at ${frameSeconds[0]} s, so firstFrameUtcMs does not map to mp4 second 0.`);
  return frameSeconds;
}

export function nativeVideoFramesAround(times: NativePowerStrikeCaptureTimes, mp4Seconds: number): NativeVideoFramesAround {
  const previous = times.videoFrameSeconds.filter(frameSeconds => frameSeconds <= mp4Seconds).at(-1) ?? null;
  const next = times.videoFrameSeconds.find(frameSeconds => frameSeconds > mp4Seconds) ?? null;
  return { mp4Seconds, previousFrameSeconds: previous, nextFrameSeconds: next };
}

export function readNativePowerStrikeCaptureTimes(): NativePowerStrikeCaptureTimes {
  const events = readCaptureEvents(resolve(nativePowerStrikeCaptureDirectory, "events.jsonl"));
  const { video, firstFrameUtcMs, nominalFps, averageFps, videoFrames, alignment } = readCaptureMedia(resolve(nativePowerStrikeCaptureDirectory, "q8.json"));
  const videoPath = resolve(nativePowerStrikeCaptureDirectory, video);
  const castStartUtcMs = singleEventUtcMs(events, "init"), shotUtcMs = singleEventUtcMs(events, "shot");
  const mp4Seconds = (utcMs: number) => (utcMs - firstFrameUtcMs) / 1000;
  return { video: videoPath, castStartMp4Seconds: mp4Seconds(castStartUtcMs), shotMp4Seconds: mp4Seconds(shotUtcMs),
    videoFrameSeconds: readVideoFrameSeconds(videoPath, videoFrames), media: { nominalFps, averageFps, videoFrames, alignment },
    source: { firstFrameUtcMs, castStartUtcMs, shotUtcMs, units: "UTC milliseconds; mp4 seconds = (utcMs - firstFrameUtcMs) / 1000",
      fields: ["q8.json media.firstFrameUtcMs", "events.jsonl kind=init utcMs (SkillEffectInit)", "events.jsonl kind=shot utcMs (SkillEffectShot)",
        "ffprobe frame=pts_time of the video stream, first frame at 0 s"] } };
}
