import type { PawnLocomotionNamedGap } from "./pawnLocomotionNamedGaps";
import { pacingAtRate, type PawnAnimationRate } from "./pawnMovementAnimationRates";
import { exPlayAnimationClipAbsentGap, exPlayAnimationSource, exPlayAnimationUnresolvedCasesGap, socialAnimNameOneUnservedGap } from "./pawnPlayAnimationNamedGaps";
import { exPlayAnimationUpdateMovementAnimType, type PawnPlayAnimGateOutcome, type PawnPlayOnceRequest } from "./pawnWaitTypeAnimation";

export const exPlayAnimationTweenSeconds = Math.fround(0.3);
const namedClipKind = 0;
const socialAnimNameOneKind = 1;
const noneClipName = "";

export type PawnPlayAnimationOutcome = "played" | "none-name" | "clip-absent" | "social-anim-name-one-unserved" | "kind-ignored";

export interface PawnPlayAnimationEventRead {
  readonly kind: number;
  readonly clip: string;
  readonly outcome: PawnPlayAnimationOutcome | "pending";
}

export interface PawnPlayAnimationEventInspection {
  readonly lastEvent: PawnPlayAnimationEventRead | null;
  readonly lastPlayedClip: string | null;
  readonly namedGaps: readonly PawnLocomotionNamedGap[];
  readonly source: string;
}

export interface PawnPlayAnimationEvent {
  playAnimation(kind: number, clip: string): void;
  takePendingPlays(isLoadedClip: (clip: string) => boolean): readonly PawnPlayOnceRequest[];
  inspection(): PawnPlayAnimationEventInspection;
}

export interface PawnPlayAnimationEventOptions {
  readonly rate: () => PawnAnimationRate;
  readonly settlePlayAnimGate: (outcome: PawnPlayAnimGateOutcome) => void;
}

export function createPawnPlayAnimationEvent(options: PawnPlayAnimationEventOptions): PawnPlayAnimationEvent {
  let pendingEvents: PawnPlayAnimationEventRead[] = [], lastEvent: PawnPlayAnimationEventRead | null = null, lastPlayedClip: string | null = null;
  let clipAbsentGap: PawnLocomotionNamedGap | null = null;
  const settleNamedClip = (pending: PawnPlayAnimationEventRead, isLoadedClip: (clip: string) => boolean): PawnPlayAnimationOutcome => {
    if (!isLoadedClip(pending.clip)) {
      options.settlePlayAnimGate({ kind: "failed" });
      clipAbsentGap = exPlayAnimationClipAbsentGap(pending.clip);
      return "clip-absent";
    }
    options.settlePlayAnimGate({ kind: "played", updateType: exPlayAnimationUpdateMovementAnimType });
    clipAbsentGap = null; lastPlayedClip = pending.clip;
    return "played";
  };
  const playPendingEvent = (pending: PawnPlayAnimationEventRead, isLoadedClip: (clip: string) => boolean): PawnPlayOnceRequest | null => {
    const outcome = settleNamedClip(pending, isLoadedClip);
    if (lastEvent === pending) lastEvent = { ...pending, outcome };
    return outcome === "played" ? { kind: "play-once", clip: pending.clip, pacing: pacingAtRate(options.rate(), exPlayAnimationTweenSeconds),
      updateType: exPlayAnimationUpdateMovementAnimType } : null;
  };
  return {
    playAnimation(kind, clip) {
      if (kind === namedClipKind && clip !== noneClipName) {
        lastEvent = { kind, clip, outcome: "pending" };
        pendingEvents.push(lastEvent);
        return;
      }
      const outcome: PawnPlayAnimationOutcome = kind === namedClipKind ? "none-name"
        : kind === socialAnimNameOneKind ? "social-anim-name-one-unserved" : "kind-ignored";
      lastEvent = { kind, clip, outcome };
    },
    takePendingPlays(isLoadedClip) {
      const events = pendingEvents;
      pendingEvents = [];
      return events.flatMap(pending => playPendingEvent(pending, isLoadedClip) ?? []);
    },
    inspection: () => ({ lastEvent, lastPlayedClip, namedGaps: [...(clipAbsentGap === null ? [] : [clipAbsentGap]), socialAnimNameOneUnservedGap,
      exPlayAnimationUnresolvedCasesGap], source: exPlayAnimationSource }),
  };
}
