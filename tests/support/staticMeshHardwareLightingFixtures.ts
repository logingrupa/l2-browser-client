import { readFileSync } from "node:fs";
import type { Direct3dLightRecord, Direct3dLightType } from "../../src/environment/model/direct3dLightRecordFill";
import type { NativeVector3 } from "../../src/environment/model/lightmapRebuild/lightmapRebuildTypes";
import type { NativePlane } from "../../src/environment/model/nativePlane";
import type { TileLevelInfoRecord, TileLightActorRecord } from "../../src/scene/world/lighting/lightmapRebuildActors";
import type { TilePartitionNodes } from "../../src/scene/world/lighting/tileLightingVisibility";

export interface HardwareEngineConstantFixture {
  readonly name: string;
  readonly va: string;
  readonly bytesHex: string;
  readonly value: number;
}

export interface HardwareImportanceFixture {
  readonly effect: number;
  readonly GL2Shader: number;
  readonly position: NativeVector3;
  readonly direction: NativeVector3;
  readonly radius: number;
  readonly brightness: number;
  readonly cone: number;
  readonly sphere: NativePlane;
  readonly nativeScore: number;
}

export interface HardwareSortFixture {
  readonly inputScores: readonly number[];
  readonly outputIndices: readonly number[];
  readonly outputScores: readonly number[];
}

export interface CapturedDynamicLight {
  readonly object: string;
  readonly effect: number;
  readonly position: NativeVector3;
  readonly direction: NativeVector3;
  readonly radius: number;
  readonly dynamicFlag: number;
  readonly changedFlag: number;
  readonly score: number;
  readonly colour: NativePlane;
}

export interface HardwareFillFixture {
  readonly token: string;
  readonly actor: string;
  readonly slot: number;
  readonly colorType: number;
  readonly lighting2X: number;
  readonly receiverSphere: NativePlane;
  readonly light: CapturedDynamicLight;
  readonly nativeFreshBytesHex: string;
  readonly boundBytesHex: string;
  readonly differingOffsets: readonly number[];
}

export interface HardwareLiveSlotSample {
  readonly token: string;
  readonly actor: string;
  readonly actorExportIndex: number;
  readonly slots: readonly (CapturedDynamicLight & { readonly slot: number; readonly exportIndex: number })[];
}

export interface HardwareReferenceLight {
  readonly slot: number;
  readonly type: 1 | 2 | 3;
  readonly diffuse: NativePlane;
  readonly position: NativeVector3;
  readonly direction: NativeVector3;
  readonly range: number;
  readonly attenuation: NativeVector3;
  readonly theta: number;
  readonly phi: number;
  readonly sourceActor: string;
}

export interface HardwareVertexReference {
  readonly captureToken: string;
  readonly world: readonly number[];
  readonly view: readonly number[];
  readonly globalAmbient: NativePlane;
  readonly lights: readonly HardwareReferenceLight[];
  readonly vertices: readonly { readonly index: number; readonly position: NativeVector3; readonly normal: NativeVector3; readonly color0: NativePlane }[];
  readonly expected: readonly { readonly vertexIndex: number; readonly postLightingDiffuseRGBA: NativePlane;
    readonly lightAttenuation: readonly { readonly sourceActor: string; readonly attenuation: number }[] }[];
}

export interface HardwareReceiverFixture {
  readonly actorExportIndex: number;
  readonly actor: string;
  readonly localToWorld: readonly number[];
  readonly receiverSphereBytesHex: string;
  readonly actorLeaves: readonly number[];
  readonly worldBox: readonly [number, number, number, number, number, number];
  readonly liveReceiverFlags: { readonly max_lights: number };
  readonly stagedFlagBits: number;
}

export interface HardwarePartitionFixture {
  readonly scenario: string;
  readonly plane: NativePlane;
  readonly lights: readonly { readonly id: string; readonly position: NativeVector3; readonly radius: number; readonly effect: number }[];
  readonly distances: readonly { readonly id: string; readonly distanceBytesHex: string }[];
  readonly output: { readonly front: readonly string[]; readonly back: readonly string[] };
}

export interface StaticMeshHardwareLightingFixtures {
  readonly engineConstants: readonly HardwareEngineConstantFixture[];
  readonly importance: readonly HardwareImportanceFixture[];
  readonly sorts: readonly HardwareSortFixture[];
  readonly fill: readonly HardwareFillFixture[];
  readonly liveSlots: readonly HardwareLiveSlotSample[];
  readonly vertexReference: HardwareVertexReference;
  readonly wall5383: { readonly actorExportIndex: number; readonly ambientBGRA: readonly number[]; readonly color0BGRA: readonly (readonly number[])[] };
  readonly rm27Receiver: { readonly actorExportIndex: number; readonly localToWorld: readonly number[] };
  readonly receivers: readonly HardwareReceiverFixture[];
  readonly partition: readonly HardwarePartitionFixture[];
  readonly unculledBounds: readonly { readonly exportIndex: number; readonly leaves: readonly number[] }[];
  readonly staticLeaves: readonly { readonly zone: number; readonly lights: readonly number[] }[];
  readonly lights: readonly TileLightActorRecord[];
  readonly levelInfos: readonly TileLevelInfoRecord[];
  readonly model: TilePartitionNodes;
}

type FieldRow = readonly [field: string, value: unknown, provenance: string];

interface RawLight {
  readonly exportIndex: number;
  readonly object: string;
  readonly actorClass: string;
  readonly fields: readonly FieldRow[];
}

interface RawLevelInfo {
  readonly exportIndex: number;
  readonly fields: readonly FieldRow[];
}

interface RawModel {
  readonly nodePlane: readonly number[];
  readonly nodeFront: readonly number[];
  readonly nodeBack: readonly number[];
  readonly nodeLeaf: readonly number[];
  readonly leafZone: readonly number[];
}

const fixturePath = new URL("../fixtures/environment/static-mesh-hardware-lighting-rm28-fixtures.json", import.meta.url);

export function float32BytesHex(values: readonly number[]): string {
  return Buffer.from(Float32Array.from(values).buffer).toString("hex");
}

export function direct3dLightRecordFromBytesHex(hex: string): Direct3dLightRecord {
  const view = new DataView(Uint8Array.from(Buffer.from(hex, "hex")).buffer);
  const floats = Array.from({ length: 25 }, (_, index) => view.getFloat32(4 + index * 4, true));
  const plane = (start: number): NativePlane => [floats[start]!, floats[start + 1]!, floats[start + 2]!, floats[start + 3]!];
  const vector = (start: number): NativeVector3 => [floats[start]!, floats[start + 1]!, floats[start + 2]!];
  return { type: view.getUint32(0, true) as Direct3dLightType, diffuse: plane(0), specular: plane(4), ambient: plane(8), position: vector(12), direction: vector(15),
    range: floats[18]!, falloff: floats[19]!, attenuation: vector(20), theta: floats[23]!, phi: floats[24]! };
}

export function float32FromBytesHex(hex: string): number[] {
  return Array.from(new Float32Array(Uint8Array.from(Buffer.from(hex, "hex")).buffer));
}

const lightingFieldsOf = (rows: readonly FieldRow[]) => new Map(rows.map(([field, value, provenance]) => [field, { value, provenance }]));

export function readStaticMeshHardwareLightingFixtures(): StaticMeshHardwareLightingFixtures {
  const raw = JSON.parse(readFileSync(fixturePath, "utf8")) as Omit<StaticMeshHardwareLightingFixtures, "lights" | "levelInfos" | "model"> & {
    readonly lights: readonly RawLight[]; readonly levelInfos: readonly RawLevelInfo[]; readonly model: RawModel };
  const lights = raw.lights.map(light => ({ exportIndex: light.exportIndex, object: light.object, actorClass: light.actorClass, fields: lightingFieldsOf(light.fields) }));
  const levelInfos = raw.levelInfos.map(levelInfo => ({ exportIndex: levelInfo.exportIndex, fields: lightingFieldsOf(levelInfo.fields) }));
  const model: TilePartitionNodes = { nodePlane: Float32Array.from(raw.model.nodePlane), nodeFront: Int32Array.from(raw.model.nodeFront),
    nodeBack: Int32Array.from(raw.model.nodeBack), nodeLeaf: Int32Array.from(raw.model.nodeLeaf), leafCount: raw.model.leafZone.length,
    leafZone: Uint8Array.from(raw.model.leafZone) };
  return { ...raw, lights, levelInfos, model };
}
