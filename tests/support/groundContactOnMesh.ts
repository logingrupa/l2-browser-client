import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { WorldGroundContact } from "../../src/world/WorldNavigation";

export function groundContactOnMesh(mesh: AbstractMesh): WorldGroundContact {
  const position = { x: 0, y: 0, z: 0 };
  return { queryPosition: position, position, controllingSample: 0,
    samples: [{ meshId: mesh.id, meshUniqueId: mesh.uniqueId, meshName: mesh.name, indexOffset: 0, triangleIndex: 0, position }] };
}
