import { readFileSync } from "node:fs";
import type { NativeVector3 } from "../../src/environment/model/lightmapRebuild/lightmapRebuildTypes";
import type { NativePlane } from "../../src/environment/model/nativePlane";

export interface Rm49LightSource {
  readonly name: string;
  readonly kind: number;
  readonly position: NativeVector3;
  readonly direction: NativeVector3;
  readonly radius: number;
  readonly colour: NativePlane;
}

export interface Rm49Sample {
  readonly location: "indoor" | "outdoor";
  readonly hour: number;
  readonly position: NativeVector3;
  readonly zone: string;
  readonly zoneAmbientVector: NativeVector3;
  readonly ambientGlow: number;
  readonly maxLights: number;
  readonly sunAffect: boolean;
  readonly cachedAmbient: string;
  readonly hourlyRGB: readonly [number, number, number] | null;
  readonly ambientCall: string;
  readonly boundsSphere: NativePlane;
  readonly receiverSphere: NativePlane;
  readonly slotLights: readonly string[];
  readonly lightCalls: readonly { readonly slot: number; readonly colorType: number; readonly scale: number }[];
  readonly sources: readonly Rm49LightSource[];
  readonly committedLights: readonly { readonly slot: number; readonly enabled: number; readonly type: number; readonly bytesLE: string }[];
  readonly registerBits: Readonly<Record<string, string>>;
  readonly registersTsv: Readonly<Record<string, string>>;
}

export interface Rm49BindFixture {
  readonly id: string;
  readonly maxLights: number;
  readonly worldKindsInListOrder: readonly number[];
  readonly pawnArrayPresent: readonly boolean[];
  readonly expectedCalls: readonly (readonly ["world" | "pawn", number, number])[];
}

export interface Rm49Fixtures {
  readonly source: { readonly packet: string; readonly files: Readonly<Record<string, string>> };
  readonly drawOrder: readonly string[];
  readonly samples: readonly Rm49Sample[];
  readonly bindFixtures: readonly Rm49BindFixture[];
  readonly classDefaultTags: readonly { readonly class: string; readonly property: string; readonly value: boolean | number }[];
  readonly ambientFixtures: readonly { readonly hour: number; readonly sourceRgb: readonly [number, number, number]; readonly packedAmbient: string;
    readonly c253Bits: readonly string[] }[];
}

export function readRm49Fixtures(): Rm49Fixtures {
  return JSON.parse(readFileSync(new URL("../fixtures/environment/actor-skinned-lighting-rm49-fixtures.json", import.meta.url), "utf8")) as Rm49Fixtures;
}

export function float32Bits(value: number): string {
  const view = new DataView(new ArrayBuffer(4));
  view.setFloat32(0, value);
  return view.getUint32(0).toString(16).padStart(8, "0");
}

export function registerBytesHex(register: readonly number[]): string {
  const bytes = new Uint8Array(16), view = new DataView(bytes.buffer);
  register.forEach((value, index) => view.setFloat32(index * 4, value, true));
  return Buffer.from(bytes).toString("hex");
}
