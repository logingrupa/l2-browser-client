import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Camera } from "@babylonjs/core/Cameras/camera";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import { cameraSceneCullAndEye, cameraSceneDeterminant } from "../../src/scene/world/bspVisibility/babylonTileVisibilityTargets";
import { sceneCullModeOfDeterminant } from "../../src/scene/world/bspVisibility/core/bspDrawCullMode";

describe("cameraSceneCullAndEye", () => {
  let engine: NullEngine, scene: Scene;
  beforeEach(() => { engine = new NullEngine(); scene = new Scene(engine); scene.useRightHandedSystem = true; });
  afterEach(() => { scene.dispose(); engine.dispose(); });

  const placedCamera = () => {
    const camera = new FreeCamera("camera", new Vector3(1.2345678, 2.3456789, 3.4567891), scene);
    camera.setTarget(new Vector3(10, 2, 3));
    camera.getViewMatrix(true);
    return camera;
  };

  it("gives the source-frame eye rounded to f32 per component and the scene cull of the same pose", () => {
    const { globalPosition } = placedCamera();
    const cullAndEye = cameraSceneCullAndEye(scene);
    expect(cullAndEye?.eye).toEqual([Math.fround(globalPosition.x * 100), Math.fround(globalPosition.z * 100), Math.fround(globalPosition.y * 100)]);
    expect(cullAndEye?.eye[0]).not.toBe(globalPosition.x * 100);
    expect(cullAndEye?.cull).toBe(sceneCullModeOfDeterminant(cameraSceneDeterminant(scene)!));
  });

  it("returns null for an orthographic camera and for a scene with no active camera", () => {
    expect(cameraSceneCullAndEye(scene)).toBeNull();
    placedCamera().mode = Camera.ORTHOGRAPHIC_CAMERA;
    expect(cameraSceneCullAndEye(scene)).toBeNull();
  });
});
