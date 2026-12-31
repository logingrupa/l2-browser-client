import { describe, expect, it } from "vitest";
import { createOrderedWorldEventEmission } from "../../src/world/orderedWorldEventEmission";
import type { WorldEvent } from "../../src/world/worldTypes";

const canceledEvent: WorldEvent = { type: "skill-cast-canceled", casterId: "local-player" };
const dieEvent: WorldEvent = { type: "die", entityId: "local-player" };
const castEvent: WorldEvent = { type: "skill-cast", casterId: "local-player", skillId: 3, level: 1, hitTimeMilliseconds: 1080 , magicSkillUseFirstShortList: []};

describe("ordered world event emission", () => {
  it("delivers at once while no reserved slot is pending", () => {
    const delivered: WorldEvent[] = [];
    const emission = createOrderedWorldEventEmission(event => delivered.push(event));
    emission.emit(dieEvent);
    expect(delivered).toEqual([dieEvent]);
  });

  it("holds later events behind a pending slot, skips an empty slot, and delivers in reservation order", () => {
    const delivered: WorldEvent[] = [];
    const emission = createOrderedWorldEventEmission(event => delivered.push(event));
    const fillFirst = emission.reserveSlot(), fillSecond = emission.reserveSlot();
    emission.emit(canceledEvent);
    fillSecond(castEvent);
    expect(delivered).toEqual([]);
    fillFirst(null);
    expect(delivered).toEqual([castEvent, canceledEvent]);
    emission.emit(dieEvent);
    expect(delivered).toEqual([castEvent, canceledEvent, dieEvent]);
  });

  it("delivers every queued event when listeners throw, then throws the one failure or all of them together", () => {
    const delivered: WorldEvent[] = [], castFailure = new Error("cast listener failed"), dieFailure = new Error("die listener failed");
    const emission = createOrderedWorldEventEmission(event => {
      delivered.push(event);
      if (event.type === "skill-cast") throw castFailure;
      if (event.type === "die") throw dieFailure;
    });
    const fillOnlyCast = emission.reserveSlot();
    emission.emit(canceledEvent);
    expect(() => fillOnlyCast(castEvent)).toThrow(castFailure);
    const fillCast = emission.reserveSlot();
    emission.emit(dieEvent);
    emission.emit(canceledEvent);
    let thrown: unknown = null;
    try { fillCast(castEvent); } catch (failure) { thrown = failure; }
    expect(thrown).toBeInstanceOf(AggregateError);
    expect((thrown as AggregateError).errors).toEqual([castFailure, dieFailure]);
    expect(delivered).toEqual([castEvent, canceledEvent, castEvent, dieEvent, canceledEvent]);
  });

  it("refuses to fill a reserved slot twice", () => {
    const emission = createOrderedWorldEventEmission(() => undefined);
    const fill = emission.reserveSlot();
    fill(null);
    expect(() => fill(null)).toThrow("A reserved world event slot was filled twice.");
  });
});
