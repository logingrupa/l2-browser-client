import type { SourcePosition, WorldPosition } from "../../../src/world/sourceFrame";
import type { SourceCollisionCylinder, WorldEvent } from "../../../src/world/worldTypes";
import type { CollisionWorld } from "../../../src/scene/world/movement/core/collisionWorld";
import { createMovementPresenter, type MovementIntent, type MovementPresenter } from "../../../src/scene/world/movement/movementPresenter";
import { npcRunsFromFirstTick, type PawnRunStart } from "../../../src/scene/world/movement/core/pawnRunStart";
import type { PawnValidateLocationGate } from "../../../src/scene/world/movement/core/pawnValidateLocation";
import { pawnRules, standingPawnValidateLocationGate, syntheticPawnHalfHeight } from "../../fixtures/movement/pawnWorldFixtures";

export const frameSeconds = 1 / 60;
export const localPlayerId = "local-player";
export const feetZ = 3;

export interface TimedIntent {
  readonly frame: number;
  readonly intent: MovementIntent;
}

export function presenterOn(world: CollisionWorld, runStart: PawnRunStart = npcRunsFromFirstTick,
  validateLocationGateOf: (entityId: string) => PawnValidateLocationGate = standingPawnValidateLocationGate) {
  const intents: TimedIntent[] = [];
  let frame = 0;
  const presenter = createMovementPresenter({
    collisionWorld: world, rules: pawnRules, reportIntent: intent => intents.push({ frame, intent }),
    validateLocationGateOf, pawnTraits: entityId => ({ isLocalPlayer: entityId === localPlayerId, runStart, flies: false }),
  });
  const advanceFrames = (frameCount: number) => {
    for (let index = 0; index < frameCount; index += 1) {
      frame += 1;
      presenter.advance(frameSeconds);
    }
  };
  return { presenter, intents, advanceFrames };
}

export const moveEvent = (entityId: string, origin: SourcePosition, destination: SourcePosition, moveType = 0): WorldEvent => ({
  type: "move", entityId, origin, destination, moveType, speeds: { walk: 80, run: 115, nonAttackSpeedRate: 1 }, collision: { radius: 9, height: syntheticPawnHalfHeight },
});

export const spawnEvent = (entityId: string, position: WorldPosition, collision: SourceCollisionCylinder | null): WorldEvent => ({
  type: "spawn", collision,
  entity: { id: entityId, kind: "monster", displayName: entityId, position, orientationRadians: 0, health: 100, maximumHealth: 100, animation: "idle" },
});

export const pawnOf = (presenter: MovementPresenter, entityId: string) => presenter.inspection().pawns.find(pawn => pawn.entityId === entityId)!;
