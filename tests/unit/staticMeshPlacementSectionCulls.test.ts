import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AssetContainer } from "@babylonjs/core/assetContainer";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Material } from "@babylonjs/core/Materials/material";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import { materialRequiresSortingInputUnreadReason } from "../../src/materials/ue2/model/materialRequiresSorting";
import {
  resolveStaticMeshPlacementCulls, staticMeshPlacementSectionCullModes, staticMeshSectionOrderUnjoinedReason, staticMeshSectionSlotUncompiledReason,
  type StaticMeshSlotPass,
} from "../../src/scene/world/lighting/staticMeshPlacementSectionCulls";
import { disposeNativeModelInstances, instantiateNativeModelPlacements } from "../../src/scene/world/nativeModelPlacements";

const identityMatrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const mirroredMatrix = [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const sortCenter = [0, 0, 0] as const;

describe("static mesh placement section culls", () => {
  let engine: NullEngine, scene: Scene;
  beforeEach(() => { engine = new NullEngine(); scene = new Scene(engine); });
  afterEach(() => { scene.dispose(); engine.dispose(); });

  const sectionMesh = (primitive: number | null) => {
    const mesh = new Mesh(`section ${primitive}`, scene);
    if (primitive !== null) mesh._internalMetadata = { gltf: { pointers: [`/meshes/0/primitives/${primitive}`] } };
    return mesh;
  };
  const pass = (passTwoSided: boolean, requiresSorting: boolean | null = false): StaticMeshSlotPass => ({ passTwoSided, requiresSorting });

  it("orders sections by glTF primitive and lets a later one-sided section inherit no culling after a TwoSided pass", () => {
    const [opaque, twoSided, later] = [sectionMesh(2), sectionMesh(0), sectionMesh(1)];
    const culls = resolveStaticMeshPlacementCulls([{ mesh: opaque, pass: pass(false) }, { mesh: twoSided, pass: pass(true) }, { mesh: later, pass: pass(false) }],
      sortCenter);
    expect(culls).toEqual({ far: { sectionsWithoutCulling: [true, true, true], meshesInheritingNoCulling: new Set([later, opaque]) }, sorted: null, reason: null });
  });

  it("keeps a near order beside the far one with the actor sort center when a near camera would change which sections inherit no culling", () => {
    const later = sectionMesh(1);
    const culls = resolveStaticMeshPlacementCulls([{ mesh: sectionMesh(0), pass: pass(true, true) }, { mesh: later, pass: pass(false) }], sortCenter);
    expect(culls).toEqual({ far: { sectionsWithoutCulling: [true, true], meshesInheritingNoCulling: new Set([later]) },
      sorted: { sortCenter, order: { sectionsWithoutCulling: [true, false], meshesInheritingNoCulling: new Set() } }, reason: null });
  });

  it("names an unread RequiresSorting input only when the order could change a cull", () => {
    const mixed = [{ mesh: sectionMesh(0), pass: pass(true, null) }, { mesh: sectionMesh(1), pass: pass(false) }];
    expect(resolveStaticMeshPlacementCulls(mixed, sortCenter).reason).toBe(materialRequiresSortingInputUnreadReason);
    const oneSided = [{ mesh: sectionMesh(0), pass: pass(false, null) }, { mesh: sectionMesh(1), pass: pass(false) }];
    expect(resolveStaticMeshPlacementCulls(oneSided, sortCenter).reason).toBeNull();
  });

  it("keeps each section on its own pass cull and names why when the section order or a slot pass is unknown", () => {
    const isolated = { sectionsWithoutCulling: [true, false], meshesInheritingNoCulling: new Set() };
    const unjoined = resolveStaticMeshPlacementCulls([{ mesh: sectionMesh(null), pass: pass(true) }, { mesh: sectionMesh(1), pass: pass(false) }], sortCenter);
    expect(unjoined).toEqual({ far: isolated, sorted: null, reason: staticMeshSectionOrderUnjoinedReason });
    const uncompiled = resolveStaticMeshPlacementCulls([{ mesh: sectionMesh(0), pass: pass(true) }, { mesh: sectionMesh(1), pass: null }], sortCenter);
    expect(uncompiled).toEqual({ far: isolated, sorted: null, reason: staticMeshSectionSlotUncompiledReason });
    expect(resolveStaticMeshPlacementCulls([{ mesh: sectionMesh(null), pass: pass(false) }], sortCenter).reason).toBeNull();
  });

  it("reports the native cull of each section from the scene and the placement matrix determinants", () => {
    const { far } = resolveStaticMeshPlacementCulls([{ mesh: sectionMesh(0), pass: pass(false) }, { mesh: sectionMesh(1), pass: pass(true) }], sortCenter);
    expect(staticMeshPlacementSectionCullModes(far, identityMatrix, 1)).toEqual(["clockwise", "none"]);
    expect(staticMeshPlacementSectionCullModes(far, mirroredMatrix, 1)).toEqual(["counter-clockwise", "none"]);
    expect(staticMeshPlacementSectionCullModes(far, mirroredMatrix, -1)).toEqual(["clockwise", "none"]);
  });

  it("flips the drawn side of a mirrored placement clone in Babylon, so a scene-culled material keeps the native face without a second flip", async () => {
    scene.activeCamera = new FreeCamera("camera", new Vector3(0, 0, -10), scene);
    const container = new AssetContainer(scene), box = MeshBuilder.CreateBox("section", { size: 1 }, scene);
    box.material = new StandardMaterial("scene-culled", scene);
    container.meshes.push(box); container.materials.push(box.material); container.removeAllFromScene();
    const instances = instantiateNativeModelPlacements(scene, new Map([["model", container]]), [
      { id: "upright", modelId: "model", sourceMesh: "Fixture.Mesh", matrix: identityMatrix },
      { id: "mirrored", modelId: "model", sourceMesh: "Fixture.Mesh", matrix: mirroredMatrix }]);
    await scene.whenReadyAsync();
    scene.render();
    const clones = instances.map(instance => instance.copy.rootNodes[0] as Mesh);
    expect(clones.map(clone => clone.material?.backFaceCulling)).toEqual([true, true]);
    expect(clones.map(clone => clone._effectiveSideOrientation)).toEqual([Material.CounterClockWiseSideOrientation, Material.ClockWiseSideOrientation]);
    disposeNativeModelInstances(instances);
  });
});
