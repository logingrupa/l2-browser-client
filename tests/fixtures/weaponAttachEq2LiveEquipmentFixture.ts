import fixtureText from "./weapon-attach-eq2-live-equipment.json?raw";
import type { SourceCoordinateFrame, SourceVector } from "../../src/assets/native/nativeWeaponAttachTransform";
import type { WeaponAttachRenderSlot } from "../../src/assets/native/nativeWeaponAttachSlot";

type StoredCoords = readonly [number, number, number, number, number, number, number, number, number, number, number, number];

export interface WeaponAttachEq2LiveEquipmentSet {
  readonly captureRow: number;
  readonly label: string;
  readonly idMode94: number;
  readonly flag8: number;
  readonly classIdsByField: { readonly rightHand: number; readonly leftHand: number; readonly bothHands: number };
  readonly renderSlots: Readonly<Record<`${WeaponAttachRenderSlot}`, { readonly classId: number; readonly mesh: string | null; readonly bone: string }>>;
}

export interface WeaponAttachEq2LiveMatrix {
  readonly captureRow: number;
  readonly label: string;
  readonly slot: WeaponAttachRenderSlot;
  readonly mesh: string;
  readonly matrixWords: readonly string[];
  readonly boneCoords: StoredCoords;
  readonly rootCoords: StoredCoords;
  readonly flag80: number;
  readonly flag84: number;
  readonly meshScale: SourceVector;
  readonly meshOrigin: SourceVector;
  readonly pawnScale4ec: number;
  readonly drawScale: number;
  readonly radius: number;
  readonly height: number;
  readonly rotator: SourceVector;
}

export interface WeaponAttachEq2LiveEquipmentFixture {
  readonly limit: string;
  readonly manifest: { readonly file: string; readonly sha256: string };
  readonly reports: Readonly<Record<"q1" | "q2" | "q3" | "q7", string>>;
  readonly capture: { readonly file: string; readonly sha256: string };
  readonly nativeTolerance: { readonly origin: number; readonly axis: number };
  readonly mfighterDefaultGloveAlias: { readonly mesh: string; readonly x: number; readonly y: number };
  readonly equipmentSets: readonly WeaponAttachEq2LiveEquipmentSet[];
  readonly matrices: readonly WeaponAttachEq2LiveMatrix[];
}

export const weaponAttachEq2LiveEquipment = JSON.parse(fixtureText) as WeaponAttachEq2LiveEquipmentFixture;

export function coordinateFrameOfStoredCoords(stored: StoredCoords): SourceCoordinateFrame {
  return { origin: [stored[0], stored[1], stored[2]], xAxis: [stored[3], stored[4], stored[5]], yAxis: [stored[6], stored[7], stored[8]],
    zAxis: [stored[9], stored[10], stored[11]] };
}

export function float32OfWord(word: string): number {
  const view = new DataView(new ArrayBuffer(4));
  view.setUint32(0, Number.parseInt(word, 16));
  return view.getFloat32(0);
}
