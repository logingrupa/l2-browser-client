import type { ActorClipEvent } from "../assets/native/actorClipEvents";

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

export interface ActorClipLoop extends ActorClipPacing {
  readonly clip: string;
}

export const keepSequenceAfterClip = "keep-sequence-after-clip";

export type ActorClipFollower = ActorClipLoop | typeof keepSequenceAfterClip | null;

export interface ActorClipPlayRequest extends ActorClipPacing {
  readonly loop: boolean;
  readonly followedBy: ActorClipFollower;
}

function loopedFollowerClip(follower: ActorClipFollower): string | undefined {
  return follower === null || follower === keepSequenceAfterClip ? undefined : follower.clip;
}

export interface ActorClipClock {
  readonly clip: string | null;
  readonly elapsedSeconds: number;
  readonly completed: boolean;
}

export const sourcePacedClipPlay: ActorClipPlayRequest = { rate: 1, tweenSeconds: 0, loop: false, followedBy: null };

export interface ActorClipPlayer {
  play(clipName: string, request: ActorClipPlayRequest): void;
  readonly previewing: string | null;
  readonly previewClock: ActorClipClock | null;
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
  const unlistedClip = [clipName, loopedFollowerClip(request.followedBy)].find(name => name !== undefined && !player.listing.clips.some(clip => clip.name === name));
  if (unlistedClip !== undefined) return `${unlistedClip} is not a clip of this package.`;
  try { player.play(clipName, request); return null; } catch (error) { return error instanceof Error ? error.message : "The clip could not be played."; }
}
