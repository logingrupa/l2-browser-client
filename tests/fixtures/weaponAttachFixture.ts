import type { WeaponHandnessOfItem, WeaponHandnessRecord } from "../../src/assets/native/weapongrpHandness";

export const servedWeapongrpRowsByItem: ReadonlyMap<number, WeaponHandnessRecord> = new Map([
  [7826, { tag: 0, handness: 1, addBone: 0 }],
  [1, { tag: 0, handness: 1, addBone: 0 }],
  [124, { tag: 0, handness: 2, addBone: 0 }],
  [8, { tag: 0, handness: 4, addBone: 0 }],
  [13, { tag: 0, handness: 5, addBone: 0 }],
  [20, { tag: 0, handness: 0, addBone: 0 }],
  [5802, { tag: 0, handness: 1, addBone: 0 }],
  [1299, { tag: 0, handness: 3, addBone: 0 }],
  [253, { tag: 0, handness: 7, addBone: 0 }],
  [2505, { tag: 0, handness: 0, addBone: 0 }],
  [6529, { tag: 0, handness: 4, addBone: 1 }],
]);

export const servedWeapongrpRowOfItem: WeaponHandnessOfItem = itemId => {
  const record = servedWeapongrpRowsByItem.get(itemId);
  return Promise.resolve(record ? { status: "listed", record } : { status: "unlisted" });
};

export const servedMFighterCollision = { collisionRadius: 9, collisionHeight: 23 } as const;
export const servedFFighterCollision = { collisionRadius: 8, collisionHeight: 23.5 } as const;

export const servedBastardSwordMeshTransform = {
  MeshOrigin: [0, 0, 0], MeshScale: [1, 1, 1], RotOrigin: [0, 0, 0],
  basis: "UEViewer SkelMeshInstance::SetMesh and RotatorToAxis; no height normalization",
  gltfParentMatrix: [1, 0, 0, 0, -0, 1, 0, 0, 0, -0, 1, 0, -0, -0, -0, 1],
} as const;

export const servedMFighterBakedParentMatrix = [-1.8920793046826606e-16, 0, -1.03, 0, 0, 1.03, 0, 0, 1.03, -0, -1.8920793046826606e-16, 0,
  -0, -0.25956, -0, 1] as const;
