import {
  playActorClip, type ActorClipListingSource, type ActorClipPlayer, type ActorClipPlayRequest, type PlayRefusalReasonOrNullWhenPlaying,
} from "../../animation/actorClipPlayback";
import type { GameWorldAdapter } from "../../world/GameWorldAdapter";
import type { NativeActorClock } from "./nativeActorChannelZero";

type UnregisterPreviewPlayer = () => void;

export interface NativeClipPreviewHub extends ActorClipListingSource {
  play(entityId: string, clip: string, request?: ActorClipPlayRequest): PlayRefusalReasonOrNullWhenPlaying;
  previewClock(entityId: string): NativeActorClock | null;
  magicCancel(entityId: string): void;
  releaseChannelZeroToMovementUpdate(entityId: string): void;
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
    magicCancel: entityId => { players.get(entityId)?.magicCancel(); },
    releaseChannelZeroToMovementUpdate: entityId => { players.get(entityId)?.releaseChannelZeroToMovementUpdate(); },
    actorClipEntityIds: () => [...players.keys()],
    actorClipListing: entityId => players.get(entityId)?.listing ?? null,
    register(entityId, player) {
      players.set(entityId, player);
      return () => { if (players.get(entityId) === player) players.delete(entityId); };
    },
  };
}

export function followMagicCancelsOnPawns(adapter: Pick<GameWorldAdapter, "subscribe">, hub: Pick<NativeClipPreviewHub, "magicCancel">): () => void {
  return adapter.subscribe(event => { if (event.type === "skill-cast-canceled") hub.magicCancel(event.casterId); });
}
