import type { Material } from "@babylonjs/core/Materials/material";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { NativeVector3 } from "../../../environment/model/lightmapRebuild/lightmapRebuildTypes";
import { staticMeshActorWithinSortedDistance } from "../staticMeshSectionCull";
import type { StaticMeshPlacementCulls } from "./staticMeshPlacementSectionCulls";

export interface StaticMeshSortedSectionMaterial {
  readonly mesh: AbstractMesh;
  readonly farMaterial: Material;
  readonly nearMaterial: Material;
}

export interface StaticMeshFollowedPlacementCulls {
  readonly culls: StaticMeshPlacementCulls;
  readonly sortedSections: readonly StaticMeshSortedSectionMaterial[];
  withinSortedDistance: boolean;
}

export type StaticMeshSectionMaterialOf = (mesh: AbstractMesh, inheritsNoCulling: boolean) => Promise<Material>;

export async function staticMeshSortedSectionMaterials(culls: StaticMeshPlacementCulls, materialOf: StaticMeshSectionMaterialOf): Promise<StaticMeshSortedSectionMaterial[]> {
  if (culls.sorted === null) return [];
  const far = culls.far.meshesInheritingNoCulling, near = culls.sorted.order.meshesInheritingNoCulling;
  const switching = [...new Set([...far, ...near])].filter(mesh => far.has(mesh) !== near.has(mesh));
  return Promise.all(switching.map(async mesh => ({ mesh, farMaterial: await materialOf(mesh, far.has(mesh)), nearMaterial: await materialOf(mesh, near.has(mesh)) })));
}

export function followStaticMeshSortedDistance(followed: StaticMeshFollowedPlacementCulls, eye: NativeVector3): void {
  if (followed.culls.sorted === null) return;
  const withinSortedDistance = staticMeshActorWithinSortedDistance(followed.culls.sorted.sortCenter, eye);
  if (withinSortedDistance === followed.withinSortedDistance) return;
  followed.withinSortedDistance = withinSortedDistance;
  for (const section of followed.sortedSections) section.mesh.material = withinSortedDistance ? section.nearMaterial : section.farMaterial;
}
