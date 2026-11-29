import type { GameWorldAdapter } from "./GameWorldAdapter";
import type { WorldEvent } from "./worldTypes";

export type SuppliedAttack = Extract<WorldEvent, { readonly type: "attack" }>;

export interface SuppliedAttackRecord {
  readonly attack: SuppliedAttack;
  readonly attackerAnimationSequence: number;
}

export interface SuppliedAttackRecords {
  latestForAttacker(attackerId: string): SuppliedAttackRecord | null;
  dispose(): void;
}

export function recordSuppliedAttacks(adapter: Pick<GameWorldAdapter, "getInitialState" | "subscribe">): SuppliedAttackRecords {
  const animationSequenceByEntityId = new Map(adapter.getInitialState().map(entity => [entity.id, entity.animationSequence ?? 0]));
  const latestRecordByAttackerId = new Map<string, SuppliedAttackRecord>();
  const stopRecording = adapter.subscribe(event => {
    if (event.type === "spawn" || event.type === "update") animationSequenceByEntityId.set(event.entity.id, event.entity.animationSequence ?? 0);
    else if (event.type === "despawn") { animationSequenceByEntityId.delete(event.entityId); latestRecordByAttackerId.delete(event.entityId); }
    else if (event.type === "attack") {
      latestRecordByAttackerId.set(event.attackerId, { attack: event, attackerAnimationSequence: animationSequenceByEntityId.get(event.attackerId) ?? 0 });
    }
  });
  return {
    latestForAttacker: attackerId => latestRecordByAttackerId.get(attackerId) ?? null,
    dispose() { stopRecording(); latestRecordByAttackerId.clear(); animationSequenceByEntityId.clear(); },
  };
}
