import { meleeAttackHoldsNativeAction } from "../../animation/meleeAttackAction";
import type { MeleeAttackAnimation } from "../../animation/meleeAttackAnimation";

export type EquipmentApplyPawn = "user-pawn" | "npc-pawn";

export interface PawnEquipmentApplyQueue {
  onEquipItem(): void;
  primeActionEnd(): void;
  updateWaitingChange(): void;
  addNativeActionHolder(holdsNativeAction: () => boolean): () => void;
  subscribeSetPawnResource(setPawnResource: () => void): () => void;
}

export function createPawnEquipmentApplyQueue(pawn: EquipmentApplyPawn): PawnEquipmentApplyQueue {
  const nativeActionHolders = new Set<() => boolean>(), setPawnResourceListeners = new Set<() => void>();
  let changeWaiting = false;
  const runSetPawnResource = () => {
    changeWaiting = false;
    for (const setPawnResource of [...setPawnResourceListeners]) setPawnResource();
  };
  const nativeActionHeld = () => [...nativeActionHolders].some(holdsNativeAction => holdsNativeAction());
  const applyWaitingChange = () => { if (changeWaiting) runSetPawnResource(); };
  return {
    onEquipItem() {
      if (pawn === "user-pawn" && nativeActionHeld()) changeWaiting = true;
      else runSetPawnResource();
    },
    primeActionEnd: applyWaitingChange,
    updateWaitingChange() { if (!nativeActionHeld()) applyWaitingChange(); },
    addNativeActionHolder(holdsNativeAction) {
      nativeActionHolders.add(holdsNativeAction);
      return () => { nativeActionHolders.delete(holdsNativeAction); };
    },
    subscribeSetPawnResource(setPawnResource) {
      setPawnResourceListeners.add(setPawnResource);
      return () => { setPawnResourceListeners.delete(setPawnResource); };
    },
  };
}

export function createMeleeHeldPawnEquipmentApplyQueue(pawn: EquipmentApplyPawn, meleeAttack: Pick<MeleeAttackAnimation, "action">): PawnEquipmentApplyQueue {
  const queue = createPawnEquipmentApplyQueue(pawn);
  queue.addNativeActionHolder(() => meleeAttackHoldsNativeAction(meleeAttack.action()));
  return queue;
}
