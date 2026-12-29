import type { SpawnedPawnAnimationInputs } from "../../src/assets/native/NativeCharacterVisual";

export interface ControllablePawnDeath {
  readonly inputs: SpawnedPawnAnimationInputs;
  die(): void;
  revive(): void;
}

export function controllablePawnDeath(): ControllablePawnDeath {
  let dead = false;
  return {
    inputs: {
      locomotionOfPawn: entityId => { throw new Error(`${entityId} has no locomotion in the controllable pawn death fixture.`); },
      deadFlagOfPawn: () => ({ isDead: () => dead }),
    },
    die() { dead = true; },
    revive() { dead = false; },
  };
}
