import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Viewport } from "@babylonjs/core/Maths/math.viewport";
import type { Scene } from "@babylonjs/core/scene";
import { getWorldCanvas } from "./getWorldCanvas";

export interface WorldCanvasSize {
  readonly width: number;
  readonly height: number;
}

const projectionViewport = new Viewport(0, 0, 1, 1);
const projectionSource = new Vector3();

export function readWorldCanvasSize(scene: Scene): WorldCanvasSize | null {
  const canvas = getWorldCanvas(scene.getEngine());
  return canvas ? { width: canvas.clientWidth, height: canvas.clientHeight } : null;
}

export function projectPositionToRef(scene: Scene, x: number, y: number, z: number, canvasSize: WorldCanvasSize, result: Vector3): boolean {
  const camera = scene.activeCamera;
  if (!camera) return false;
  camera.viewport.toGlobalToRef(canvasSize.width, canvasSize.height, projectionViewport);
  Vector3.ProjectToRef(projectionSource.copyFromFloats(x, y, z), Matrix.IdentityReadOnly, scene.getTransformMatrix(), projectionViewport, result);
  return true;
}
