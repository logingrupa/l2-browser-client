import type { WeaponHandnessOfItem, WeaponHandnessRecord } from "../../src/assets/native/weapongrpHandness";

export const servedWeapongrpRowsByItem: ReadonlyMap<number, WeaponHandnessRecord> = new Map([
  [7826, { tag: 0, handness: 1, addBone: 0 }],
  [2, { tag: 0, handness: 1, addBone: 0 }],
  [18, { tag: 0, handness: 0, addBone: 0 }],
  [2517, { tag: 0, handness: 3, addBone: 0 }],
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
  [7575, { tag: 0, handness: 5, addBone: 1 }],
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

export const orthoRotationOr1Q2LiveMFighterSwordBone = {
  source: "OR1 q2 2dc5a515 replay dec27-main.jsonl 8689d91e row 4 and q2-cases.jsonl 027d09e9 rows 0-1 (Core 9462f87a operators in an emulator)",
  boneCoords: {
    origin: [-7.5145263671875, -5.315545082092285, 23.065208435058594],
    xAxis: [-0.6462064385414124, -0.19137915968894958, -0.7387768626213074],
    yAxis: [0.715146005153656, 0.18610027432441711, -0.6737453937530518],
    zAxis: [0.26642733812332153, -0.9637119174003601, 0.016604723408818245],
  },
  offsetMeshSpace: [-0.6462064385414124, 0.715146005153656, 0.26642733812332153],
  rootScaleCases: [
    { rootScale: 1.03, composedXAxis: [-0.33805903792381287, 0.9334397315979004, 0.2744201421737671], forwardDotWorldOffset: 0.9999993800761061 },
    { rootScale: 1, composedXAxis: [-0.3282126784324646, 0.9062521457672119, 0.26642733812332153], forwardDotWorldOffset: 1.0000000189875626 },
  ],
  attachmentForwardRow: [-0.3281987685267538, 0.9062819312014554, 0.2663431465625763],
  rotator: { pitch: 2812, yaw: 20008, roll: 16204 },
} as const;
