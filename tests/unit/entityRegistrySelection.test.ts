import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import type { CharacterVisual, CharacterVisualFactory } from "../../src/assets/CharacterVisual";
import { EntityRegistry } from "../../src/entities/EntityRegistry";
import { NativeSliceAdapter } from "../../src/world/NativeSliceAdapter";
import type { WorldEvent } from "../../src/world/worldTypes";
import { installMiniDom, type MiniDom } from "./support/miniDom";
import { servedCharacterZeroPresentation } from "../support/localPlayerPresentationFixture";

const createInertVisual: CharacterVisualFactory = (scene, entity) => {
  const root = new TransformNode(entity.id, scene);
  return {
    root, hasNativeModel: false, modelId: null, ready: Promise.resolve(), forwardDirection: null, missingAssetDiagnostic: null,
    animation: { state: entity.animation, playback: null, setState() {}, update() {} },
    bounds: { minimum: Vector3.Zero(), maximum: Vector3.One(), labelHeight: 1, selectionRadius: 0.5 },
    attachmentSnapshot: () => [], armorRenderSlots: () => [], attachmentAnchor: () => null, sourceClock: () => null, setEntity() {}, dispose: () => root.dispose(),
  } as unknown as CharacterVisual;
};

describe("EntityRegistry selection listeners", () => {
  let miniDom: MiniDom, engine: NullEngine, scene: Scene, adapter: NativeSliceAdapter, registry: EntityRegistry;
  let gremlinId: string;
  beforeEach(() => {
    miniDom = installMiniDom();
    engine = new NullEngine();
    scene = new Scene(engine);
    adapter = new NativeSliceAdapter({ x: 0, y: 0, z: 0 }, servedCharacterZeroPresentation);
    registry = new EntityRegistry(scene, adapter, miniDom.document.createElement("div") as unknown as HTMLElement, () => {}, { createVisual: createInertVisual });
    const events: WorldEvent[] = [];
    const unsubscribe = adapter.subscribe(event => events.push(event));
    adapter.dispatch({ type: "spawn-npc", npcId: 20001 });
    unsubscribe();
    const spawn = events.find(event => event.type === "spawn");
    if (spawn?.type !== "spawn") throw new Error("The Gremlin spawn record is missing.");
    gremlinId = spawn.entity.id;
  });
  afterEach(() => {
    registry.dispose(); adapter.dispose(); scene.dispose(); engine.dispose(); miniDom.restore();
  });

  it("tells each listener the new selection once per change and nothing for a repeated or unknown selection", () => {
    const selections: (string | null)[] = [];
    registry.onSelectionChange(selectedEntityId => selections.push(selectedEntityId));
    registry.select(gremlinId);
    registry.select(gremlinId);
    registry.select("no-such-entity");
    registry.select(null);
    expect(selections).toEqual([gremlinId, null]);
    expect(registry.selectedEntity).toBeNull();
  });

  it("tells listeners the selection cleared when the selected entity despawns, and stops after unsubscribe", () => {
    const selections: (string | null)[] = [];
    const unsubscribe = registry.onSelectionChange(selectedEntityId => selections.push(selectedEntityId));
    registry.select(gremlinId);
    adapter.dispatch({ type: "despawn", entityId: gremlinId });
    expect(selections).toEqual([gremlinId, null]);
    unsubscribe();
    registry.select("local-player");
    expect(selections).toEqual([gremlinId, null]);
  });

  it("clears the selected target when the local player dies, as OnDie's SetSelectedActor(None) does, and keeps it on another pawn's die", () => {
    const selections: (string | null)[] = [];
    registry.onSelectionChange(selectedEntityId => selections.push(selectedEntityId));
    registry.select(gremlinId);
    adapter.dispatch({ type: "die", entityId: gremlinId });
    expect(registry.selectedEntityId).toBe(gremlinId);
    adapter.dispatch({ type: "die", entityId: "local-player" });
    expect(selections).toEqual([gremlinId, null]);
    expect(registry.selectedEntity).toBeNull();
  });

  it("reads the selected entity's supplied health after a set-health record", () => {
    registry.select(gremlinId);
    adapter.dispatch({ type: "set-health", entityId: gremlinId, health: 37 });
    expect(registry.selectedEntity).toMatchObject({ id: gremlinId, health: 37 });
  });
});
