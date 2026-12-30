import type { ActorClipEvent } from "../assets/native/actorClipEvents";
import type { NativeActorClock } from "../assets/native/NativeActor";

export interface ActorClip {
  readonly name: string;
  readonly durationSeconds: number;
  readonly events: readonly ActorClipEvent[];
}

export interface ActorClipListing {
  readonly clips: readonly ActorClip[];
  readonly eventsWithoutClip: readonly ActorClipEvent[];
}

export interface ActorClipPacing {
  readonly rate: number;
  readonly tweenSeconds: number;
}

export interface ActorClipPlayRequest extends ActorClipPacing {
  readonly loop: boolean;
}

export const sourcePacedClipPlay: ActorClipPlayRequest = { rate: 1, tweenSeconds: 0, loop: false };

export type ClipPreviewHandBack = "next-movement-update" | "magic-stop-wait";

export interface ActorClipPlayer {
  play(clipName: string, request: ActorClipPlayRequest): void;
  endPreview(handBack: ClipPreviewHandBack): void;
  readonly previewing: string | null;
  readonly previewClock: NativeActorClock | null;
  readonly listing: ActorClipListing;
}

export interface ActorClipListingSource {
  actorClipEntityIds(): readonly string[];
  actorClipListing(entityId: string): ActorClipListing | null;
  previewing(entityId: string): string | null;
}

interface LoadedActorClip {
  readonly name: string;
  readonly durationSeconds: number;
}

export type PlayRefusalReasonOrNullWhenPlaying = string | null;

function compareEventsBySourceTime(first: ActorClipEvent, second: ActorClipEvent): number {
  return first.normalizedTime - second.normalizedTime || first.ordinal - second.ordinal;
}

function compareEventsByOrdinal(first: ActorClipEvent, second: ActorClipEvent): number {
  return first.ordinal - second.ordinal;
}

export function listActorClips(loadedClips: readonly LoadedActorClip[], events: readonly ActorClipEvent[]): ActorClipListing {
  const eventsByClipName = new Map<string, ActorClipEvent[]>();
  for (const clip of loadedClips) {
    if (eventsByClipName.has(clip.name)) throw new Error(`Actor clip ${clip.name} appears twice in the loaded clip list.`);
    eventsByClipName.set(clip.name, []);
  }
  const eventsWithoutClip: ActorClipEvent[] = [];
  for (const event of events) (eventsByClipName.get(event.clip) ?? eventsWithoutClip).push(event);
  return {
    clips: loadedClips.map(clip => ({ name: clip.name, durationSeconds: clip.durationSeconds,
      events: (eventsByClipName.get(clip.name) ?? []).sort(compareEventsBySourceTime) })),
    eventsWithoutClip: eventsWithoutClip.sort(compareEventsByOrdinal),
  };
}

export function playActorClip(player: ActorClipPlayer | undefined, clipName: string,
  request: ActorClipPlayRequest = sourcePacedClipPlay): PlayRefusalReasonOrNullWhenPlaying {
  if (!player) return "The native model has not loaded yet.";
  if (!player.listing.clips.some(clip => clip.name === clipName)) return `${clipName} is not a clip of this package.`;
  try { player.play(clipName, request); return null; } catch (error) { return error instanceof Error ? error.message : "The clip could not be played."; }
}
