import {
  playActorClip, type ActorClipListingSource, type ActorClipPlayer, type ActorClipPlayRequest, type ClipPreviewHandBack, type PlayRefusalReasonOrNullWhenPlaying,
} from "../../animation/actorClipPlayback";
import type { NativeActorClock } from "./NativeActor";

type UnregisterPreviewPlayer = () => void;

export interface NativeClipPreviewHub extends ActorClipListingSource {
  play(entityId: string, clip: string, request?: ActorClipPlayRequest): PlayRefusalReasonOrNullWhenPlaying;
  previewClock(entityId: string): NativeActorClock | null;
  endClipPreview(entityId: string, handBack: ClipPreviewHandBack): void;
  actorClipPlayer(entityId: string): ActorClipPlayer | undefined;
  register(entityId: string, player: ActorClipPlayer): UnregisterPreviewPlayer;
}

export function createNativeClipPreviewHub(): NativeClipPreviewHub {
  const players = new Map<string, ActorClipPlayer>();
  return {
    play: (entityId, clip, request) => playActorClip(players.get(entityId), clip, request),
    actorClipPlayer: entityId => players.get(entityId),
    previewing: entityId => players.get(entityId)?.previewing ?? null,
    previewClock: entityId => players.get(entityId)?.previewClock ?? null,
    endClipPreview: (entityId, handBack) => { players.get(entityId)?.endPreview(handBack); },
    actorClipEntityIds: () => [...players.keys()],
    actorClipListing: entityId => players.get(entityId)?.listing ?? null,
    register(entityId, player) {
      players.set(entityId, player);
      return () => { if (players.get(entityId) === player) players.delete(entityId); };
    },
  };
}
