import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export const nativePowerStrikeCaptureDirectory = "C:/laragon/l2b-orchestration/rea-in/20261129-power-strike-cast-pc1";

export interface NativePowerStrikeCaptureTimes {
  readonly video: string;
  readonly castStartMp4Seconds: number;
  readonly shotMp4Seconds: number;
  readonly source: {
    readonly firstFrameUtcMs: number;
    readonly castStartUtcMs: number;
    readonly shotUtcMs: number;
    readonly fields: readonly string[];
    readonly units: string;
  };
}

interface CaptureEventRecord { readonly utcMs: number; readonly kind: string }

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

function readFirstFrameUtcMs(q8Path: string): { readonly video: string; readonly firstFrameUtcMs: number } {
  const document: unknown = JSON.parse(readFileSync(q8Path, "utf8"));
  const media = typeof document === "object" && document !== null ? (document as { media?: unknown }).media : undefined;
  const { video, firstFrameUtcMs } = (typeof media === "object" && media !== null ? media : {}) as Record<string, unknown>;
  if (typeof video !== "string" || typeof firstFrameUtcMs !== "number") throw new Error(`${q8Path} has no media.video and numeric media.firstFrameUtcMs.`);
  return { video, firstFrameUtcMs };
}

export function readNativePowerStrikeCaptureTimes(directory = nativePowerStrikeCaptureDirectory): NativePowerStrikeCaptureTimes {
  const events = readCaptureEvents(resolve(directory, "events.jsonl"));
  const { video, firstFrameUtcMs } = readFirstFrameUtcMs(resolve(directory, "q8.json"));
  const castStartUtcMs = singleEventUtcMs(events, "init"), shotUtcMs = singleEventUtcMs(events, "shot");
  const mp4Seconds = (utcMs: number) => (utcMs - firstFrameUtcMs) / 1000;
  return { video: resolve(directory, video), castStartMp4Seconds: mp4Seconds(castStartUtcMs), shotMp4Seconds: mp4Seconds(shotUtcMs),
    source: { firstFrameUtcMs, castStartUtcMs, shotUtcMs, units: "UTC milliseconds; mp4 seconds = (utcMs - firstFrameUtcMs) / 1000",
      fields: ["q8.json media.firstFrameUtcMs", "events.jsonl kind=init utcMs (SkillEffectInit)", "events.jsonl kind=shot utcMs (SkillEffectShot)"] } };
}
