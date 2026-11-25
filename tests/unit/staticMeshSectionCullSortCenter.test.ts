import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Scene } from "@babylonjs/core/scene";
import type { NativeVector3 } from "../../src/environment/model/lightmapRebuild/lightmapRebuildTypes";
import {
  resolveStaticMeshPlacementCulls, staticMeshActorSortCenter, staticMeshActorSortSphereUnstagedReason, staticMeshPlacementCullOrder, type StaticMeshSlotPass,
} from "../../src/scene/world/lighting/staticMeshPlacementSectionCulls";
import { followStaticMeshSortedDistance, staticMeshSortedSectionMaterials } from "../../src/scene/world/lighting/staticMeshSortedSectionMaterials";
import { STATIC_MESH_SECTION_SORT_CONSTANTS, staticMeshActorWithinSortedDistance } from "../../src/scene/world/staticMeshSectionCull";
import { stagedHardwareReceiverSphere } from "../support/stagedHardwareReceiverSphere";

const rm38Delivery = "rea-in/20261113-roadmap/static-mesh-sort-inputs-rm38 (commit 7dbca219, rm38.json a22fd79c, manifest b770d6aa, verified-static-mesh-sort-inputs-rm38.md)";

function float32OfBits(bits: number): number {
  const view = new DataView(new ArrayBuffer(4));
  view.setUint32(0, bits);
  return view.getFloat32(0);
}

const vectorOfBits = (bits: readonly [number, number, number]): NativeVector3 => [float32OfBits(bits[0]), float32OfBits(bits[1]), float32OfBits(bits[2])];
const treeSphereCenter = vectorOfBits([0x4672b6d8, 0x47c7ab2f, 0xc54c1646]);
const treeLocation = vectorOfBits([0x467321ba, 0x47c7ac1c, 0xc56afa00]);
const eyeBelowTreeLocation: NativeVector3 = [treeLocation[0], treeLocation[1], Math.fround(treeLocation[2] - 8000)];
const treeActorExport = 4295;

describe(`static mesh actor sort distance (RM-38 ${rm38Delivery})`, () => {
  it("keeps the strict 0x4c800000 compare of Engine 0x1067bf27..0x1067bfa1", () => {
    expect(STATIC_MESH_SECTION_SORT_CONSTANTS.sortedDistanceSquared).toMatchObject({ value: 67108864, status: "confirmed-interlude" });
    expect(staticMeshActorWithinSortedDistance([0, 0, 0], [8191, 0, 0])).toBe(true);
    expect(staticMeshActorWithinSortedDistance([0, 0, 0], [8192, 0, 0])).toBe(false);
    expect(staticMeshActorWithinSortedDistance([0, 0, 0], [Number.NaN, 0, 0])).toBe(false);
  });

  it("rounds SizeSquared to f32 before the compare, so a double sum just under the threshold lands on it and selects bucket 0", () => {
    const x = 8192 - 2 ** -11, y = 2.75;
    expect(y * y + x * x).toBeLessThan(67108864);
    expect(Math.fround(y * y + x * x)).toBe(67108864);
    expect(staticMeshActorWithinSortedDistance([0, 0, 0], [-x, -y, 0])).toBe(false);
  });

  it("buckets 20_21 StaticMeshActor2583 by its export 62 sphere bits, where its Location would flip the bucket under an eye 8000 below the Location", () => {
    expect(treeSphereCenter).toEqual([15533.7109375, 102230.3671875, -3265.39208984375]);
    expect(staticMeshActorWithinSortedDistance(treeSphereCenter, eyeBelowTreeLocation)).toBe(false);
    expect(staticMeshActorWithinSortedDistance(treeLocation, eyeBelowTreeLocation)).toBe(true);
  });

  it("takes the sort center from the staged SMHR receiver sphere and has none for an unresolved row or unstaged receivers", () => {
    const receivers = stagedHardwareReceiverSphere(treeActorExport, treeSphereCenter, float32OfBits(0x44588984), treeActorExport + 1);
    expect(staticMeshActorSortCenter(receivers, treeActorExport)).toEqual(treeSphereCenter);
    expect(staticMeshActorSortCenter(receivers, treeActorExport + 1)).toBeNull();
    expect(staticMeshActorSortCenter({ status: "unstaged", reason: "hourly-lighting-input-unstaged:SMHR.sphere" }, treeActorExport)).toBeNull();
  });
});

describe(`static mesh sorted section culls follow the camera (RM-38 ${rm38Delivery})`, () => {
  let engine: NullEngine, scene: Scene;
  beforeEach(() => { engine = new NullEngine(); scene = new Scene(engine); });
  afterEach(() => { scene.dispose(); engine.dispose(); });

  const sectionMesh = (primitive: number) => {
    const mesh = new Mesh(`section ${primitive}`, scene);
    mesh._internalMetadata = { gltf: { pointers: [`/meshes/0/primitives/${primitive}`] } };
    return mesh;
  };
  const pass = (passTwoSided: boolean, requiresSorting: boolean): StaticMeshSlotPass => ({ passTwoSided, requiresSorting });

  it("names the unstaged sort sphere instead of using Location when the near order would change a cull", () => {
    const culls = resolveStaticMeshPlacementCulls([{ mesh: sectionMesh(0), pass: pass(true, true) }, { mesh: sectionMesh(1), pass: pass(false, false) }], null);
    expect(culls).toMatchObject({ sorted: null, reason: staticMeshActorSortSphereUnstagedReason, far: { sectionsWithoutCulling: [true, true] } });
  });

  it("switches the inheriting section between its no-culling and culled materials only when the eye crosses the threshold", async () => {
    const sortingTwoSided = sectionMesh(0), opaque = sectionMesh(1);
    const culls = resolveStaticMeshPlacementCulls([{ mesh: sortingTwoSided, pass: pass(true, true) }, { mesh: opaque, pass: pass(false, false) }], treeSphereCenter);
    expect(culls.reason).toBeNull();
    expect(staticMeshPlacementCullOrder(culls, false).sectionsWithoutCulling).toEqual([true, true]);
    expect(staticMeshPlacementCullOrder(culls, true).sectionsWithoutCulling).toEqual([true, false]);
    const culled = new StandardMaterial("culled", scene), withoutCulling = new StandardMaterial("without culling", scene);
    const sortedSections = await staticMeshSortedSectionMaterials(culls, async (_, inheritsNoCulling) => inheritsNoCulling ? withoutCulling : culled);
    expect(sortedSections).toEqual([{ mesh: opaque, farMaterial: withoutCulling, nearMaterial: culled }]);
    opaque.material = withoutCulling;
    const followed = { culls, sortedSections, withinSortedDistance: false };
    followStaticMeshSortedDistance(followed, eyeBelowTreeLocation);
    expect([followed.withinSortedDistance, opaque.material]).toEqual([false, withoutCulling]);
    followStaticMeshSortedDistance(followed, treeLocation);
    expect([followed.withinSortedDistance, opaque.material]).toEqual([true, culled]);
    opaque.material = null;
    followStaticMeshSortedDistance(followed, treeSphereCenter);
    expect(opaque.material).toBeNull();
    followStaticMeshSortedDistance(followed, eyeBelowTreeLocation);
    expect([followed.withinSortedDistance, opaque.material]).toEqual([false, withoutCulling]);
  });
});
