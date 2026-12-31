import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EntityRegistry } from "../../src/entities/EntityRegistry";
import type { GameWorldAdapter } from "../../src/world/GameWorldAdapter";
import { attackTargetDeadReason } from "../../src/world/sandboxCommands";
import type { WorldEvent } from "../../src/world/worldTypes";
import { WorldInterface } from "../../src/ui/WorldInterface";
import { fakeMedia, installMiniDom, memoryStorage, throwingStorage, type FakeElement, type MiniDom } from "./support/miniDom";

let dom: MiniDom;
const interfaces: WorldInterface[] = [];
let registry: { localPlayer: null; selectedEntity: null; selectedEntityId: string | null; count: number; localPlayerPosition: { x: number; y: number; z: number } | null };

function localPlayerAttackOf(targetId: string): WorldEvent {
  return { type: "attack", attackerId: "local-player", targetId, flags: 0, soulshot: false };
}

function create(storage: Parameters<typeof memoryStorage>[0] | "throwing" = {}) {
  const app = dom.document.createElement("main"), canvas = dom.document.createElement("canvas");
  app.append(canvas); dom.document.body.append(app);
  canvas.rect = { left: 0, top: 0, width: 1280, height: 800 };
  const dispatch = vi.fn();
  const listeners = new Set<(event: WorldEvent) => void>();
  const subscribe = (listener: (event: WorldEvent) => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
  const emit = (event: WorldEvent) => { for (const listener of listeners) listener(event); };
  registry = { localPlayer: null, selectedEntity: null, selectedEntityId: null, count: 3, localPlayerPosition: null };
  const ui = new WorldInterface({ dispatch, subscribe } as unknown as GameWorldAdapter, () => registry as unknown as EntityRegistry, canvas as unknown as HTMLCanvasElement,
    { location: "20_20 · native world section", coordinateUnit: "m" }, { storage: storage === "throwing" ? throwingStorage() : memoryStorage(storage) });
  interfaces.push(ui);
  return { ui, canvas, app, dispatch, emit, listeners, root: ui.root as unknown as FakeElement };
}

beforeEach(() => { dom = installMiniDom(); });
afterEach(() => { for (const ui of interfaces.splice(0)) ui.dispose(); dom.restore(); });

describe("WorldInterface HUD and developer sheet", () => {
  it("puts only the native session actions inside the sheet's General group", () => {
    const { ui, root } = create();
    const sheet = root.querySelector(".dev-sheet")!;
    expect(sheet).toBe(ui.sheet.element);
    const sessionActions = root.querySelector(".secondary-actions")!;
    expect(sheet.contains(sessionActions)).toBe(true);
    expect(sessionActions.children.map(button => button.dataset.action)).toEqual(["pause", "despawn"]);
    expect(root.querySelector('[data-action="despawn"]')!.disabled).toBe(true);
  });

  it("keeps HUD actions, diagnostics and test ids in the DOM", () => {
    const { ui, root } = create();
    for (const action of ["attack", "run", "idle", "pause", "despawn"]) expect(root.querySelector(`[data-action="${action}"]`), action).not.toBeNull();
    for (const removedAction of ["teleport", "spawn", "missing-model"]) expect(root.querySelector(`[data-action="${removedAction}"]`), removedAction).toBeNull();
    for (const testId of ["fps", "entity-count", "coordinates", "world-status", "player-name", "player-health", "target-name", "target-health", "dev-sheet-toggle"]) {
      expect(root.querySelector(`[data-testid="${testId}"]`), testId).not.toBeNull();
    }
    expect(root.querySelector(".world-location h1")!.textContent).toBe("20_20 · native world section");
    expect(root.querySelector(".action-bar")!.querySelector('[data-action="attack"]')).not.toBeNull();
    expect(root.querySelector(".demo-controls")).toBeNull();
    ui.update(.2, 59.6);
    expect(root.querySelector('[data-testid="fps"]')!.textContent).toBe("60");
    expect(root.querySelector('[data-testid="entity-count"]')!.textContent).toBe("3");
  });

  it("toggles the sheet from the HUD and dispatches the session actions from inside it", () => {
    const { ui, root, dispatch } = create();
    const toggle = root.querySelector('[data-testid="dev-sheet-toggle"]')!;
    expect(toggle.getAttribute("aria-controls")).toBe(ui.sheet.element.id);
    toggle.click();
    expect(ui.sheet.isOpen).toBe(true);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    const pause = root.querySelector('[data-action="pause"]')!;
    pause.click();
    expect(dispatch).toHaveBeenCalledWith({ type: "set-paused", isPaused: true });
    expect(pause.textContent).toBe("Resume");
    toggle.click();
    expect(ui.sheet.isOpen).toBe(false);
  });

  it("restores a pinned docked sheet, and dispose returns the canvas width", () => {
    const { ui, canvas } = create({ "l2.devSheet.v1": JSON.stringify({ open: true, pinned: true, snap: "half", tab: "general", collapsed: {} }) });
    expect(ui.sheet.isDocked).toBe(true);
    expect(canvas.style.width).toBe("calc(100% - 384px)");
    const resizes = dom.window.resizeEvents;
    ui.dispose(); interfaces.length = 0;
    expect(canvas.style.width).toBe("");
    expect(dom.window.resizeEvents).toBe(resizes + 1);
    expect(dom.document.body.querySelector(".dev-sheet")).toBeNull();
  });

  it("shows a tap-for-sound chip until audio unlocks and marks the armed gait", () => {
    const { ui, root } = create();
    const cue = root.querySelector('[data-testid="hud-sound-cue"]')!;
    expect(cue.hidden).toBe(true);
    let state = "locked";
    const unlock = vi.fn();
    const stopSound = ui.watchSound(() => state, unlock);
    expect(cue.hidden).toBe(false);
    expect(cue.textContent).toContain("Tap anywhere for sound");
    cue.click();
    expect(unlock).toHaveBeenCalledOnce();
    state = "running"; ui.update(.2, 60);
    expect(cue.hidden).toBe(true);
    state = "suspended"; ui.update(.2, 60);
    expect(cue.hidden).toBe(false);
    stopSound();
    expect(cue.hidden).toBe(true);
    let worldAudioMixerLocked = true;
    const stopLocked = ui.watchSound(() => worldAudioMixerLocked);
    expect(cue.hidden).toBe(false);
    expect(cue.dataset.state).toBe("locked");
    worldAudioMixerLocked = false; ui.update(.2, 60);
    expect(cue.hidden).toBe(true);
    stopLocked();

    let gait = "run";
    const walk = dom.document.createElement("button"); walk.dataset.action = "walk";
    root.querySelector('[data-action="run"]')!.after(walk);
    const stopGait = ui.bindGait(() => gait);
    expect(root.querySelector('[data-action="run"]')!.getAttribute("aria-pressed")).toBe("true");
    expect(walk.getAttribute("aria-pressed")).toBe("false");
    gait = "walk"; walk.click();
    expect(walk.getAttribute("aria-pressed")).toBe("true");
    expect(root.querySelector('[data-action="run"]')!.getAttribute("aria-pressed")).toBe("false");
    stopGait();
    expect(walk.hasAttribute("aria-pressed")).toBe(false);
  });

  it("sends the HUD attack as the attack command on the selected entity and names a missing selection instead", () => {
    const { ui, root, dispatch, emit } = create();
    const status = root.querySelector('[data-testid="world-status"]')!;
    root.querySelector('[data-action="attack"]')!.click();
    expect(dispatch).not.toHaveBeenCalled();
    expect(status.textContent).toBe("No selected target: tap or click an entity first.");
    registry.selectedEntityId = "npc-20001-1";
    dispatch.mockImplementation(() => emit(localPlayerAttackOf("npc-20001-1")));
    root.querySelector('[data-action="attack"]')!.click();
    ui.attackSelectedTarget();
    expect(dispatch.mock.calls).toEqual([[{ type: "attack", targetId: "npc-20001-1", flags: 0, soulshot: false }],
      [{ type: "attack", targetId: "npc-20001-1", flags: 0, soulshot: false }]]);
    expect(status.textContent).toBe("Attack demonstration");
  });

  it("names the adapter's attack refusal instead of claiming an attack, ignoring other commands' refusals and other attackers' attacks", () => {
    const { ui, root, dispatch, emit } = create();
    const status = root.querySelector('[data-testid="world-status"]')!;
    registry.selectedEntityId = "npc-20001-1";
    dispatch.mockImplementationOnce(() => emit({ type: "command-rejected", commandType: "attack", reason: attackTargetDeadReason }));
    ui.attackSelectedTarget();
    expect(status.textContent).toBe(`Attack refused: ${attackTargetDeadReason}`);
    dispatch.mockImplementationOnce(() => {
      emit({ type: "command-rejected", commandType: "cast-skill", reason: "cast-skill-unknown" });
      emit({ type: "attack", attackerId: "npc-20001-1", targetId: "local-player", flags: 0, soulshot: false });
      emit(localPlayerAttackOf("npc-20001-1"));
    });
    ui.attackSelectedTarget();
    expect(status.textContent).toBe("Attack demonstration");
  });

  it("shows the HUD attack outcome when the adapter delivers it after a cast queued before it, and stops following outcomes once disposed", () => {
    const { ui, root, emit, listeners } = create();
    const status = root.querySelector('[data-testid="world-status"]')!;
    registry.selectedEntityId = "npc-20001-1";
    ui.attackSelectedTarget();
    expect(status.textContent).not.toContain("Attack");
    emit({ type: "command-rejected", commandType: "attack", reason: attackTargetDeadReason });
    expect(status.textContent).toBe(`Attack refused: ${attackTargetDeadReason}`);
    emit(localPlayerAttackOf("npc-20001-1"));
    expect(status.textContent).toBe(`Attack refused: ${attackTargetDeadReason}`);
    ui.dispose();
    expect(listeners.size).toBe(0);
  });

  it("clears transient action statuses after a few seconds or once the player moves", () => {
    const { ui, root, dispatch, emit } = create();
    const status = root.querySelector('[data-testid="world-status"]')!;
    registry.selectedEntityId = "npc-20001-1";
    dispatch.mockImplementationOnce(() => emit(localPlayerAttackOf("npc-20001-1")));
    root.querySelector('[data-action="attack"]')!.click();
    expect(status.textContent).toBe("Attack demonstration");
    ui.update(3.9, 60);
    expect(status.textContent).toBe("Attack demonstration");
    ui.update(.2, 60);
    expect(status.textContent).toBe("");
    ui.showStatus("World load failed.");
    ui.update(10, 60);
    expect(status.textContent).toBe("World load failed.");
    registry.localPlayerPosition = { x: 0, y: 0, z: 0 };
    ui.showStatus("Walk demonstration · tap the ground to walk there", { transient: true });
    ui.update(.1, 60);
    expect(status.textContent).toContain("Walk demonstration");
    registry.localPlayerPosition = { x: .4, y: 0, z: .1 };
    ui.update(.1, 60);
    expect(status.textContent).toBe("");
  });

  it("measures the top HUD and action bar so a full phone sheet never covers them", () => {
    dom.window.matchMedia = fakeMedia({ narrow: true }).matchMedia;
    const { ui, root, canvas, app } = create();
    app.rect = { left: 0, top: 0, width: 390, height: 844 };
    root.querySelector(".world-header")!.rect = { left: 12, top: 12, width: 366, height: 60 };
    root.querySelector(".target-panel")!.rect = { left: 100, top: 86, width: 190, height: 34 };
    root.querySelector(".world-bottom")!.rect = { left: 12, top: 700, width: 366, height: 62 };
    ui.sheet.open(); ui.sheet.setSnap("full");
    const viewportHeightMinusTargetPanelBottomMinusBottomHudReserveMinusGap = 844 - 120 - (62 + 18) - 8;
    expect(ui.sheet.inspect()).toMatchObject({ mode: "bottom", snap: "full", docked: true, dock: "height", height: viewportHeightMinusTargetPanelBottomMinusBottomHudReserveMinusGap });
    expect(canvas.style.height).toBe("calc(100% - 636px)");
    ui.sheet.setSnap("half");
    expect(ui.sheet.inspect().height).toBe(464);
    expect(root.hasAttribute("data-dev-sheet-open")).toBe(true);
    expect(root.dataset.devSheetMode).toBe("bottom");
  });

  it("places the HUD and the entity labels exactly over the canvas rectangle", () => {
    const { ui, canvas, root } = create();
    canvas.rect = { left: 24, top: 40, width: 932, height: 430 };
    ui.update(.1, 60);
    const labels = ui.labels as unknown as FakeElement;
    for (const overlay of [root, labels]) {
      expect({ left: overlay.style.left, top: overlay.style.top, width: overlay.style.width, height: overlay.style.height })
        .toEqual({ left: "24px", top: "40px", width: "932px", height: "430px" });
    }
  });

  it("works when storage throws", () => {
    const { ui, root } = create("throwing");
    (root.querySelector('[data-testid="dev-sheet-toggle"]')!).click();
    ui.sheet.setPinned(true);
    expect(ui.sheet.inspect()).toMatchObject({ open: true, pinned: true, persisted: false });
  });
});
