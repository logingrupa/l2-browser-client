import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { ArcRotateCamera } from "@babylonjs/core/Cameras/arcRotateCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { projectPositionToRef, readWorldCanvasSize } from "../../src/scene/projectPosition";

let engine: NullEngine;
beforeEach(() => { engine = new NullEngine(); });
afterEach(() => { engine.dispose(); vi.restoreAllMocks(); });

it("projects world positions into the CSS size of the rendering canvas", () => {
  const renderingCanvas = { tagName: "CANVAS", clientWidth: 800, clientHeight: 360 } as HTMLCanvasElement;
  const otherInputElement = { tagName: "CANVAS", clientWidth: 0, clientHeight: 0 } as HTMLCanvasElement;
  vi.spyOn(engine, "getRenderingCanvas").mockReturnValue(renderingCanvas);
  vi.spyOn(engine, "getInputElement").mockReturnValue(otherInputElement);
  const scene = new Scene(engine);
  scene.activeCamera = new ArcRotateCamera("World camera", -Math.PI / 2, Math.PI / 2, 5, Vector3.Zero(), scene);
  scene.updateTransformMatrix(true);
  const canvasSize = readWorldCanvasSize(scene), point = new Vector3();
  expect(canvasSize).toEqual({ width: 800, height: 360 });
  expect(projectPositionToRef(scene, 0, 0, 0, canvasSize!, point)).toBe(true);
  expect(point.x).toBeCloseTo(400);
  expect(point.y).toBeCloseTo(180);
  expect(point.z).toBeGreaterThan(0);
  expect(point.z).toBeLessThan(1);
  scene.dispose();
});

it("reports no canvas size for an engine without a DOM surface", () => {
  const scene = new Scene(engine);
  expect(readWorldCanvasSize(scene)).toBeNull();
  scene.dispose();
});
