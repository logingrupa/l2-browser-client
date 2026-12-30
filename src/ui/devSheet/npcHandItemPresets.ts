export interface NpcHandItemPreset {
  readonly rw2NpcRow: number;
  readonly caseName: string;
  readonly rightHandItemId: number;
  readonly leftHandItemId: number;
  readonly liveWeaponType: number;
}

export const emptyNpcHandItemId = 0;

export const npcHandItemPresetSource = "rea-deliveries/20261228-run-wait-rw2 rw2-npc.jsonl ba8c14ef rows 9 to 21 (row 0 is the first line), the "
  + "NpcInfo rightHand and leftHand ints of npc 30001 with the live CurWeaponType +0x71d of each, as q3.json adbb3110 weaponTypeByHands; an item id "
  + "0 is an empty hand (User +0xb4 or +0xb8 holds 0), and the row 21 chest item 22 is not sent because the chest has no effect.";

export const npcHandItemPresets: readonly NpcHandItemPreset[] = [
  { rw2NpcRow: 9, caseName: "right 1HS", rightHandItemId: 1, leftHandItemId: 0, liveWeaponType: 1 },
  { rw2NpcRow: 10, caseName: "right 2HS", rightHandItemId: 70, leftHandItemId: 0, liveWeaponType: 2 },
  { rw2NpcRow: 11, caseName: "right dual", rightHandItemId: 2516, leftHandItemId: 0, liveWeaponType: 1 },
  { rw2NpcRow: 12, caseName: "both dual", rightHandItemId: 2516, leftHandItemId: 2516, liveWeaponType: 3 },
  { rw2NpcRow: 13, caseName: "right pole", rightHandItemId: 15, leftHandItemId: 0, liveWeaponType: 4 },
  { rw2NpcRow: 14, caseName: "right bow", rightHandItemId: 13, leftHandItemId: 0, liveWeaponType: 5 },
  { rw2NpcRow: 15, caseName: "left bow", rightHandItemId: 0, leftHandItemId: 13, liveWeaponType: 5 },
  { rw2NpcRow: 16, caseName: "right throw", rightHandItemId: 2507, leftHandItemId: 0, liveWeaponType: 6 },
  { rw2NpcRow: 17, caseName: "right fist", rightHandItemId: 253, leftHandItemId: 0, liveWeaponType: 1 },
  { rw2NpcRow: 18, caseName: "both fist", rightHandItemId: 253, leftHandItemId: 253, liveWeaponType: 7 },
  { rw2NpcRow: 19, caseName: "shield only", rightHandItemId: 0, leftHandItemId: 18, liveWeaponType: 1 },
  { rw2NpcRow: 20, caseName: "1HS and shield", rightHandItemId: 1, leftHandItemId: 18, liveWeaponType: 1 },
  { rw2NpcRow: 21, caseName: "chest only", rightHandItemId: 0, leftHandItemId: 0, liveWeaponType: 0 },
];

export function npcHandItemPresetLabel(preset: NpcHandItemPreset): string {
  return `rw2-npc row ${preset.rw2NpcRow}: ${preset.caseName} (R ${preset.rightHandItemId}, L ${preset.leftHandItemId}, live CurWeaponType `
    + `${preset.liveWeaponType})`;
}
