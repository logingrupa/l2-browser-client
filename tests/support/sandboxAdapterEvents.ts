import type { GameWorldAdapter } from "../../src/world/GameWorldAdapter";
import type { WorldEntity, WorldEvent } from "../../src/world/worldTypes";

export function recordAdapterEvents(adapter: GameWorldAdapter): WorldEvent[] {
  const receivedEvents: WorldEvent[] = [];
  adapter.subscribe(event => receivedEvents.push(event));
  return receivedEvents;
}

export function spawnedEntitiesOfEvents(events: readonly WorldEvent[]): WorldEntity[] {
  return events.flatMap(event => event.type === "spawn" ? [event.entity] : []);
}
