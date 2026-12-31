import { pinnedRw17AddendumText } from "./rw17AddendumFixture";

export interface CastSliceTickRow {
  readonly case: string; readonly row: "tick"; readonly ms: number; readonly dt: number; readonly clip: string; readonly frame: number; readonly channelRate: number;
  readonly slice500: number; readonly activeTime51c: number;
}
export interface CastSliceDrawRow { readonly case: string; readonly row: "draw"; readonly clip: string; readonly frame: number; readonly activeTime51c: number }
export interface CastSliceEventRow { readonly case: string; readonly row: "event"; readonly event: string; readonly clip?: string }
export type CastSliceRow = CastSliceTickRow | CastSliceDrawRow | CastSliceEventRow;

export interface CastSliceSequence { readonly name: string; readonly frames: number; readonly rate: number; readonly notifies: readonly (readonly [number, string])[] }
export interface CastSlicePlan {
  readonly magicType52c: number; readonly castSpeed6b8: number; readonly hitTime510: number; readonly tween518: number; readonly rate524: number; readonly loopSlice504: number;
  readonly names: readonly string[]; readonly due58c: readonly number[]; readonly sequences: readonly CastSliceSequence[];
}
export interface CastGapRow {
  readonly case: string; readonly slice: number; readonly clip: string; readonly frames: number; readonly playRate: number; readonly due: number;
  readonly activeTimeAtAnimEnd: number; readonly activeTimeAtSliceTest: number; readonly nextSliceMs: number; readonly nextSlice: number; readonly nextClip: string;
  readonly ticksWithWaitClip: number;
  readonly waitPlay: { readonly name: string; readonly rate: number; readonly tween: number };
}
export interface NotifyStopRow { readonly case: string; readonly clip: string; readonly notifyTimes: readonly number[]; readonly after: number }

export const castSliceRows = pinnedRw17AddendumText("cast-slice-ticks.jsonl").split("\n").filter(line => line.length > 0)
  .map(line => JSON.parse(line) as CastSliceRow);
export const castSlicePlans = JSON.parse(pinnedRw17AddendumText("cast-slice-plans.json")) as Record<string, CastSlicePlan>;
export const castGaps = JSON.parse(pinnedRw17AddendumText("cast-gaps.json")) as { gaps: CastGapRow[]; notifyStops: NotifyStopRow[] };

export interface ExactCastTick { readonly tick: CastSliceTickRow; readonly draw: CastSliceDrawRow; readonly notified: boolean }

export function exactTicksOfCase(caseName: string): readonly ExactCastTick[] {
  const rows = castSliceRows.filter(row => row.case === caseName), ticks: ExactCastTick[] = [];
  let notified = false;
  rows.forEach((row, index) => {
    if (row.row === "event" && row.event === "notify") notified = true;
    if (row.row !== "tick") return;
    const following = rows.slice(index + 1).find(candidate => candidate.row !== "event");
    if (following?.row === "draw") ticks.push({ tick: row, draw: following, notified });
    notified = false;
  });
  return ticks;
}

export function sequenceOfPlan(plan: CastSlicePlan, clip: string): CastSliceSequence {
  const sequence = plan.sequences.find(candidate => candidate.name === clip);
  if (sequence === undefined) throw new Error(`The RW-17 cast slice plan has no sequence ${clip}.`);
  return sequence;
}

export function clipSecondsOfSequence(sequence: CastSliceSequence): number {
  return sequence.frames / sequence.rate;
}
