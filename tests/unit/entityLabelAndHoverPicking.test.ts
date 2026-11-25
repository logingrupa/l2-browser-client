import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Viewport } from "@babylonjs/core/Maths/math.viewport";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { PointerEventTypes, PointerInfo } from "@babylonjs/core/Events/pointerEvents";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { EntityLabel } from "../../src/ui/EntityLabel";
import { attachTargeting } from "../../src/entities/attachTargeting";
import type { EntityRegistry } from "../../src/entities/EntityRegistry";
import type { GameWorldAdapter } from "../../src/world/GameWorldAdapter";
import type { WorldEntity } from "../../src/world/worldTypes";
import { installMiniDom, type MiniDom } from "./support/miniDom";

const entity: WorldEntity = { id: "npc-1", kind: "monster", displayName: "Fixture", appearanceId: "fixture", health: 5, maximumHealth: 10,
  position: { x: 0, y: 0, z: 0 }, orientationRadians: 0, animation: "idle" };

let dom: MiniDom, engine: NullEngine, scene: Scene;

beforeEach(() => {
  dom = installMiniDom();
  engine = new NullEngine(); scene = new Scene(engine);
  const camera = new FreeCamera("camera", new Vector3(0, 0, -10), scene);
  camera.setTarget(Vector3.Zero());
});

afterEach(() => { scene.dispose(); engine.dispose(); dom.restore(); });

function countedTransformWrites(label: EntityLabel): string[] {
  const writes: string[] = [];
  Object.defineProperty(label.element.style, "transform", { set: (value: string) => { writes.push(value); }, get: () => writes.at(-1) ?? "", configurable: true });
  return writes;
}

describe("entity label placement", () => {
  it("places the label at the projected point by transform, and writes again only when the point moves", () => {
    const label = new EntityLabel(dom.document.body as unknown as HTMLElement, entity, () => {});
    const writes = countedTransformWrites(label), size = { width: 800, height: 600 }, position = new Vector3(0, 0, 0);
    scene.render();
    const expected = Vector3.Project(new Vector3(0, 1.5, 0), Matrix.IdentityReadOnly, scene.getTransformMatrix(), new Viewport(0, 0, 1, 1).toGlobal(800, 600));
    label.update(scene, position, 1.5, size);
    label.update(scene, position, 1.5, size);
    expect(writes).toEqual([`translate(${expected.x}px, ${expected.y}px) translate(-50%, -100%)`]);
    expect(label.element.hidden).toBe(false);
    position.x = .5;
    label.update(scene, position, 1.5, size);
    expect(writes).toHaveLength(2);
  });

  it("hides a label behind the camera or outside the canvas without moving it", () => {
    const label = new EntityLabel(dom.document.body as unknown as HTMLElement, entity, () => {});
    const writes = countedTransformWrites(label);
    scene.render();
    label.update(scene, new Vector3(0, 0, -20), 0, { width: 800, height: 600 });
    expect(label.element.hidden).toBe(true);
    label.update(scene, new Vector3(500, 0, 0), 0, { width: 800, height: 600 });
    expect(label.element.hidden).toBe(true);
    expect(writes).toEqual([]);
  });
});

describe("door hover picking", () => {
  function pointerMove(): void {
    scene.onPointerObservable.notifyObservers(new PointerInfo(PointerEventTypes.POINTERMOVE, { button: 0 } as PointerEvent, null));
  }

  it("picks once per rendered frame however many pointer moves arrive, and stops after release", () => {
    const door = MeshBuilder.CreateBox("door", { size: 2 }, scene);
    const hovered: (AbstractMesh | null)[] = [];
    const pick = vi.spyOn(scene, "pick");
    const release = attachTargeting(scene, {} as EntityRegistry, {} as GameWorldAdapter, undefined, { hover: mesh => hovered.push(mesh), activate: () => false, cancel: () => {} });
    scene.pointerX = 400; scene.pointerY = 300;
    for (let move = 0; move < 8; move++) pointerMove();
    expect(pick).not.toHaveBeenCalled();
    scene.render();
    expect(pick).toHaveBeenCalledTimes(1);
    scene.render();
    expect(pick).toHaveBeenCalledTimes(1);
    expect(hovered).toHaveLength(1);
    release();
    pointerMove(); scene.render();
    expect(pick).toHaveBeenCalledTimes(1);
    expect(door.isDisposed()).toBe(false);
  });
});
