import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorldEntity, WorldEvent } from "../../src/world/worldTypes";
import type { NativeWindowBoundEntities } from "../../src/ui/nativeWindows/nativeWindowRenderer";
import { installMiniDom, type FakeElement, type MiniDom } from "./support/miniDom";

const layerDouble = vi.hoisted(() => ({ create: vi.fn(), refresh: vi.fn(), dispose: vi.fn() }));
vi.mock("../../src/ui/nativeWindows/nativeWindowLayer", () => ({ createNativeWindowLayer: layerDouble.create }));

const { mountSandboxWindowLayer } = await import("../../src/runtime/mountSandboxWindowLayer");

const localPlayer: WorldEntity = { id: "local-player", kind: "local-player", displayName: "Fighter", health: 90, maximumHealth: 100,
  position: { x: 0, y: 0, z: 0 }, orientationRadians: 0, animation: "idle" };
const gremlin: WorldEntity = { ...localPlayer, id: "native-npc-20001-1", kind: "monster", displayName: "Gremlin", health: 37 };

function createEntitySource() {
  const selectionListeners = new Set<(selectedEntityId: string | null) => void>();
  const entitySource = {
    localPlayer: localPlayer as WorldEntity | null,
    selectedEntity: null as WorldEntity | null,
    onSelectionChange: (listener: (selectedEntityId: string | null) => void) => { selectionListeners.add(listener); return () => { selectionListeners.delete(listener); }; },
  };
  const changeSelection = (entity: WorldEntity | null) => {
    entitySource.selectedEntity = entity;
    for (const listener of [...selectionListeners]) listener(entity?.id ?? null);
  };
  return { entitySource, selectionListeners, changeSelection };
}

describe("mountSandboxWindowLayer", () => {
  let dom: MiniDom;
  beforeEach(() => {
    dom = installMiniDom();
    layerDouble.refresh.mockReset(); layerDouble.dispose.mockReset();
    layerDouble.create.mockReset().mockReturnValue({ open: vi.fn(), refresh: layerDouble.refresh, dispose: layerDouble.dispose });
  });
  afterEach(() => { dom.restore(); });

  function mount() {
    const root = dom.document.createElement("section");
    const sheet = dom.document.createElement("div");
    root.append(sheet);
    dom.document.body.append(root);
    const listeners = new Set<(event: WorldEvent) => void>();
    const adapter = { subscribe: (listener: (event: WorldEvent) => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; } };
    const selection = createEntitySource();
    const mounted = mountSandboxWindowLayer(root as unknown as HTMLElement, adapter, selection.entitySource);
    const emit = (event: WorldEvent) => { for (const listener of [...listeners]) listener(event); };
    const readBoundEntities = layerDouble.create.mock.calls[0]![1] as () => NativeWindowBoundEntities;
    return { root, sheet, listeners, mounted, emit, readBoundEntities, ...selection };
  }

  it("puts the layer host under the sheet with position and size only and builds the layer on it", () => {
    const { root, sheet } = mount();
    const host = root.children[0] as FakeElement;
    expect(root.children[1]).toBe(sheet);
    expect(host.style.position).toBe("absolute");
    expect(host.style.inset).toBe("0");
    expect(host.getAttribute("class")).toBeNull();
    expect(host.getAttribute("style")).toBeNull();
    expect(layerDouble.create).toHaveBeenCalledWith(host, expect.any(Function));
  });

  it("reads the local player and the current selection as the bound entities", () => {
    const { readBoundEntities, changeSelection } = mount();
    expect(readBoundEntities()).toEqual({ localPlayer, selectedTarget: null });
    changeSelection(gremlin);
    expect(readBoundEntities()).toEqual({ localPlayer, selectedTarget: gremlin });
  });

  it("refreshes the open windows on any entity update and on a selection change, and on nothing else", () => {
    const { emit, changeSelection } = mount();
    emit({ type: "spawn", entity: localPlayer, collision: null });
    emit({ type: "attack", attackerId: "local-player", targetId: gremlin.id, flags: 0, soulshot: false });
    expect(layerDouble.refresh).not.toHaveBeenCalled();
    emit({ type: "update", entity: gremlin });
    emit({ type: "update", entity: localPlayer });
    expect(layerDouble.refresh).toHaveBeenCalledTimes(2);
    changeSelection(gremlin);
    expect(layerDouble.refresh).toHaveBeenCalledTimes(3);
  });

  it("disposes the layer, removes the host and unsubscribes once, however often it is released", () => {
    const { root, listeners, selectionListeners, mounted, emit, changeSelection } = mount();
    mounted.release();
    mounted.release();
    expect(layerDouble.dispose).toHaveBeenCalledOnce();
    expect(root.children).toHaveLength(1);
    expect(listeners.size).toBe(0);
    expect(selectionListeners.size).toBe(0);
    emit({ type: "update", entity: localPlayer });
    changeSelection(gremlin);
    expect(layerDouble.refresh).not.toHaveBeenCalled();
  });
});
