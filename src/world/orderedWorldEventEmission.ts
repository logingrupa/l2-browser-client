import type { WorldEvent } from "./worldTypes";

export interface OrderedWorldEventEmission {
  emit(event: WorldEvent): void;
  reserveSlot(): (event: WorldEvent | null) => void;
}

interface EmissionSlot {
  settled: boolean;
  event: WorldEvent | null;
}

export function createOrderedWorldEventEmission(deliver: (event: WorldEvent) => void): OrderedWorldEventEmission {
  const pendingSlots: EmissionSlot[] = [];
  let flushing = false;
  const flushSettledSlots = () => {
    if (flushing) return;
    flushing = true;
    const deliveryFailures: unknown[] = [];
    try {
      while (pendingSlots[0]?.settled) {
        const { event } = pendingSlots.shift()!;
        if (event === null) continue;
        try { deliver(event); } catch (failure) { deliveryFailures.push(failure); }
      }
    } finally { flushing = false; }
    if (deliveryFailures.length === 1) throw deliveryFailures[0];
    if (deliveryFailures.length > 1) throw new AggregateError(deliveryFailures, "World event listeners failed while delivering queued events.");
  };
  return {
    emit(event) {
      if (pendingSlots.length === 0) { deliver(event); return; }
      pendingSlots.push({ settled: true, event });
      flushSettledSlots();
    },
    reserveSlot() {
      const slot: EmissionSlot = { settled: false, event: null };
      pendingSlots.push(slot);
      return event => {
        if (slot.settled) throw new Error("A reserved world event slot was filled twice.");
        slot.settled = true;
        slot.event = event;
        flushSettledSlots();
      };
    },
  };
}
