import type { GameWorldAdapter } from "../world/GameWorldAdapter";
import type { WorldEvent } from "../world/worldTypes";

type SkillCastEvent = Extract<WorldEvent, { readonly type: "skill-cast" }>;

export interface SkillCastRecordInspection {
  readonly casts: number;
  readonly lastCast: SkillCastEvent | null;
  readonly lastRejection: string | null;
}

export interface SkillCastRecord {
  inspection(): SkillCastRecordInspection;
  release(): void;
}

export function recordSkillCasts(adapter: Pick<GameWorldAdapter, "subscribe">): SkillCastRecord {
  let casts = 0;
  let lastCast: SkillCastEvent | null = null;
  let lastRejection: string | null = null;
  const unsubscribe = adapter.subscribe(event => {
    if (event.type === "skill-cast") { casts += 1; lastCast = event; }
    if (event.type === "command-rejected" && event.commandType === "cast-skill") lastRejection = event.reason;
  });
  return { inspection: () => ({ casts, lastCast, lastRejection }), release: unsubscribe };
}
