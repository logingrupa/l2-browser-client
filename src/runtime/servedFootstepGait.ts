import type { FootstepGait } from "../audio/footstepSurfaces";
import type { WorldEntity } from "../world/worldTypes";

export const servedMoveTypeSource = "The footstep move byte [pawn+0x14d8]+0x434 is written by UGameEngine::OnChangeMoveType 0x10489080 (early return when unchanged, "
  + "types 0 and 1 load the speed triplet), called from ChangeMoveTypePacket through UGameEngine slot +0x280 at 0x10427bb4/ba, a server packet "
  + "(Engine.dll 4dd2f63c; rea-in/20261204-footstep-fs3 q7 ea0816a8)";

const servedEntityWithoutMoveTypeRuns: FootstepGait = "run";

export function servedFootstepGaitOf(servedEntity: (entityId: string) => Pick<WorldEntity, "locomotion"> | null): (entityId: string) => FootstepGait | null {
  return entityId => {
    const entity = servedEntity(entityId);
    return entity === null ? null : entity.locomotion ?? servedEntityWithoutMoveTypeRuns;
  };
}
