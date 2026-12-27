import type { FootstepGait } from "../audio/footstepSurfaces";
import type { WorldEntity } from "../world/worldTypes";
import { liveOfflineViewerCaptures } from "../shared/liveOfflineViewerCaptures";

export const servedMoveTypeSource = "The footstep move byte [pawn+0x14d8]+0x434 is written by UGameEngine::OnChangeMoveType 0x10489080 (early return when unchanged, "
  + "types 0 and 1 load the speed triplet), called from ChangeMoveTypePacket through UGameEngine slot +0x280 at 0x10427bb4/ba, a server packet "
  + "(Engine.dll 4dd2f63c; rea-in/20261204-footstep-fs3 q7 ea0816a8). Confirmed "
  + `${liveOfflineViewerCaptures} (fs3-q7 e218d8c2): only OnChangeMoveType changed the byte, 1 to 0 and 0 to 1; OnMoveToLocation, OnStopMove, `
  + "OnValidateLocation, OnTeleportToLocation and a repeated type left it unchanged, and it kept its value while the pawn stood, with the handlers called "
  + "directly with fixture arguments, not from server packets. UserInfo, spawn and update initialization and object copies also write +0x434 "
  + "(0x10435555, 0x104973e3, 0x1049652a, 0x1049547c, 0x10442df7, 0x103d6bc0, 0x103d739e) when a pawn is set up";

export function servedFootstepGaitOf(servedEntity: (entityId: string) => Pick<WorldEntity, "locomotion"> | null): (entityId: string) => FootstepGait | null {
  return entityId => {
    const entity = servedEntity(entityId);
    return entity?.locomotion ?? null;
  };
}
