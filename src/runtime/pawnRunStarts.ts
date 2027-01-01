import type { ChargrpWalkAnimFrameOfRow } from "../assets/native/chargrpWalkAnimFrames";
import type { MovementNativeRules } from "../scene/world/movement/core/movementRules";
import {
  npcRunsFromFirstTick, pawnRunStartAfterWalkSequence, pawnRunStartOfWalkAnimFrame, unservedPawnRunStart, type PawnRunStart, type PawnWalkSequenceLookup,
} from "../scene/world/movement/core/pawnRunStart";
import type { GameWorldAdapter } from "../world/GameWorldAdapter";
import type { WorldEntity, WorldEvent } from "../world/worldTypes";

type SpawnEvent = Extract<WorldEvent, { readonly type: "spawn" }>;

export interface PawnRunStarts {
  runStartOf(entityId: string): PawnRunStart;
  release(): void;
}

export interface PawnRunStartsOptions {
  readonly adapter: Pick<GameWorldAdapter, "subscribe">;
  readonly initialSpawns: readonly SpawnEvent[];
  readonly walkAnimFrameOfRow: ChargrpWalkAnimFrameOfRow;
  readonly rules: MovementNativeRules;
  readonly walkSequenceOf: (entityId: string) => PawnWalkSequenceLookup;
}

function runStartOfSpawnedEntity(entity: WorldEntity, walkAnimFrameOfRow: ChargrpWalkAnimFrameOfRow, rules: MovementNativeRules): PawnRunStart {
  if (entity.kind === "npc" || entity.kind === "monster") return npcRunsFromFirstTick;
  if (entity.characterTemplateIndex === undefined) return unservedPawnRunStart(`${entity.id}-has-no-chargrp-index`);
  const walkAnimFrame = walkAnimFrameOfRow(entity.characterTemplateIndex);
  return walkAnimFrame.status === "served" ? pawnRunStartOfWalkAnimFrame(walkAnimFrame.walkAnimFrame, rules) : unservedPawnRunStart(walkAnimFrame.reason);
}

export function followPawnRunStarts(options: PawnRunStartsOptions): PawnRunStarts {
  const runStartsByEntityId = new Map<string, PawnRunStart>();
  const followSpawnRecord = (event: WorldEvent) => {
    if (event.type === "spawn") runStartsByEntityId.set(event.entity.id, runStartOfSpawnedEntity(event.entity, options.walkAnimFrameOfRow, options.rules));
    else if (event.type === "despawn") runStartsByEntityId.delete(event.entityId);
  };
  options.initialSpawns.forEach(followSpawnRecord);
  const unsubscribe = options.adapter.subscribe(followSpawnRecord);
  return {
    runStartOf: entityId => {
      const spawnRunStart = runStartsByEntityId.get(entityId);
      if (spawnRunStart === undefined) return unservedPawnRunStart(`${entityId}-has-no-spawn-record`);
      return pawnRunStartAfterWalkSequence(spawnRunStart, () => options.walkSequenceOf(entityId));
    },
    release: unsubscribe,
  };
}
