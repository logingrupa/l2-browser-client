import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { Scene } from "@babylonjs/core/scene";
import { driveNativeSkyVisibility, type LoadedNativeSkyVisibility } from "../../src/scene/world/nativeSkyVisibility";
import type { SkyPartMesh } from "../../src/scene/world/skyDrawQueueBinding";
import { sourcePositionToWorld } from "../../src/world/sourceFrame";
import { readCelestialBillboardsDb30Fixtures } from "../support/celestialBillboardsDb30Fixtures";
import { stagedSkyVisibilityModel } from "../support/stagedSkyFixtures";

const model = stagedSkyVisibilityModel();
const [skyX, skyY, skyZ] = readCelestialBillboardsDb30Fixtures().sharedSkyZone.location;
const skyLocation = { x: skyX, y: skyY, z: skyZ };
const partSourceMaterials = Array.from({ length: model.partCount }, (_, part) => `Sky.Shaders.Part${part}`);
const loaded: LoadedNativeSkyVisibility = { model, skyLocation, skyZoneIndex: 0, partSourceMaterials };

function partMesh(scene: Scene, part: number): SkyPartMesh {
  let indexCount = 0;
  model.rangePart.forEach((rangePart, range) => {
    if (rangePart === part) indexCount = Math.max(indexCount, model.rangeFirstIndex[range]! + model.rangeIndexCount[range]!);
  });
  const mesh = new Mesh(`sky part ${part}`, scene), vertexData = new VertexData();
  vertexData.positions = new Float32Array(indexCount * 3);
  vertexData.indices = Uint32Array.from({ length: indexCount }, (_, index) => index);
  vertexData.applyToMesh(mesh, true);
  return { mesh, sourceReference: partSourceMaterials[part]!, passTwoSided: false, materialIndexOfCull: cull => (cull === "none" ? 1 : 0) };
}

describe("native sky visibility frame state", () => {
  let engine: NullEngine, scene: Scene;
  beforeEach(() => {
    engine = new NullEngine();
    scene = new Scene(engine);
    const eye = sourcePositionToWorld(skyLocation);
    const camera = new FreeCamera("sky view", new Vector3(eye.x, eye.y, eye.z), scene);
    scene.activeCamera = camera;
    camera.getViewMatrix(true);
  });
  afterEach(() => { vi.restoreAllMocks(); scene.dispose(); engine.dispose(); });

  it("publishes the frame state with the render target and viewport sizes, keeps it while nothing changes and recomputes it on a resize", () => {
    const meshes = Array.from({ length: model.partCount }, (_, part) => partMesh(scene, part));
    const driver = driveNativeSkyVisibility(scene, meshes, loaded, 0);
    expect(driver.frameState()).toBeNull();
    driver.step(true);
    const first = driver.frameState()!;
    expect(first.canvas).toEqual({ renderTargetSize: [engine.getRenderWidth(), engine.getRenderHeight()],
      viewportSize: [engine.getRenderWidth(), engine.getRenderHeight()] });
    driver.step(true);
    expect(driver.frameState()).toBe(first);
    const [firstWidth, firstHeight] = first.canvas.renderTargetSize;
    vi.spyOn(engine, "getRenderWidth").mockReturnValue(firstWidth * 2);
    vi.spyOn(engine, "getRenderHeight").mockReturnValue(firstHeight * 2);
    driver.step(true);
    const resized = driver.frameState()!;
    expect(resized).not.toBe(first);
    expect(resized.canvas).toEqual({ renderTargetSize: [firstWidth * 2, firstHeight * 2], viewportSize: [firstWidth * 2, firstHeight * 2] });
    driver.step(false);
    expect(driver.frameState()).toBeNull();
  });
});
