import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import { entityBodyScreenPoint, worldPositionScreenPoint } from "../../src/runtime/entityBodyScreenPoint";

const canvasSize = { width: 1440, height: 900 };

function presentedEntity(x: number, y: number, z: number) {
  return { position: { x, y, z }, bounds: { minimum: [-0.5, 0, -0.5] as [number, number, number], maximum: [0.5, 2, 0.5] as [number, number, number], labelHeight: 2.2, selectionRadius: 0.5 } };
}

describe("entityBodyScreenPoint", () => {
  let engine: NullEngine, scene: Scene;
  beforeEach(() => {
    engine = new NullEngine();
    scene = new Scene(engine);
    const camera = new ArcRotateCamera("Body point camera", -Math.PI / 2, Math.PI / 2, 10, new Vector3(0, 1, 0), scene);
    scene.activeCamera = camera;
    camera.computeWorldMatrix();
    scene.updateTransformMatrix();
  });
  afterEach(() => { scene.dispose(); engine.dispose(); });

  it("projects the middle of the entity's height above its position onto the canvas", () => {
    const point = entityBodyScreenPoint(scene, presentedEntity(0, 0, 0), canvasSize);
    expect(point?.x).toBeCloseTo(canvasSize.width / 2, 3);
    expect(point?.y).toBeCloseTo(canvasSize.height / 2, 3);
  });

  it("projects a world position onto the canvas and refuses one off the canvas", () => {
    const point = worldPositionScreenPoint(scene, { x: 0, y: 1, z: 0 }, canvasSize);
    expect(point?.x).toBeCloseTo(canvasSize.width / 2, 3);
    expect(point?.y).toBeCloseTo(canvasSize.height / 2, 3);
    expect(worldPositionScreenPoint(scene, { x: 500, y: 1, z: 0 }, canvasSize)).toBeNull();
  });

  it("returns null for an entity behind the camera or off the canvas", () => {
    expect(entityBodyScreenPoint(scene, presentedEntity(0, 0, -20), canvasSize)).toBeNull();
    expect(entityBodyScreenPoint(scene, presentedEntity(500, 0, 0), canvasSize)).toBeNull();
  });
});
