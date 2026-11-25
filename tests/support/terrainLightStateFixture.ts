import { readFileSync } from "node:fs";
import type { TileLightActorRecord } from "../../src/scene/world/lighting/lightmapRebuildActors";
import { readLightingFields } from "../../src/scene/world/lighting/lightingFieldRecords";
import { float32FromHex } from "./terrainSector20Fixture";

export interface LiveAmbientRead {
  readonly tile: string;
  readonly sector: string;
  readonly frame: number;
  readonly renderStateAmbient: { readonly id: string; readonly hr: string; readonly hexLE: string };
  readonly lastSet: { readonly frame: number; readonly caller: string; readonly arg: string };
  readonly lastPop: { readonly frame: number; readonly caller: string; readonly ambientBytesBGRA: string };
  readonly lastPush: { readonly frame: number; readonly caller: string; readonly ambientBytesBGRA: string };
  readonly lastSubmit: { readonly frame: number; readonly caller: string; readonly arg: string };
  readonly terrainStateAmbientBGRA: string;
  readonly slotsEnabledLE: readonly string[];
  readonly materialHexLE: string;
  readonly worldHexLE: string;
}

export interface TerrainFillCase {
  readonly name: string;
  readonly effect: number;
  readonly colorType: number;
  readonly lighting2X: number;
  readonly receiverSphereF32LE: string;
  readonly positionF32LE: string;
  readonly radiusF32LE: string;
  readonly colourF32LE: string;
  readonly directionF32LE: string;
  readonly success: boolean;
  readonly localRecordHex: string;
}

export interface GroupReplayCandidate {
  readonly name: string;
  readonly position: readonly [number, number, number];
  readonly radius: number;
  readonly dynamic: number;
  readonly changed: number;
  readonly time: boolean;
  readonly kind: number;
  readonly effect: number;
}

export interface GroupReplayCase {
  readonly case: string;
  readonly box: readonly number[];
  readonly candidates: readonly GroupReplayCandidate[];
  readonly retained: readonly (string | null)[];
}

export interface LiveTerrainSample {
  readonly localIndex: number;
  readonly vertexBytesLE: string;
  readonly diffuseARGB: string;
}

export interface TerrainLightStateFixture {
  readonly source: { readonly commit: string; readonly files: Readonly<Record<string, string>> };
  readonly ambient: Readonly<Record<"20_20" | "20_21", LiveAmbientRead>>;
  readonly fills: { readonly cases: readonly TerrainFillCase[] };
  readonly groupSelection: { readonly controlledReplay: readonly GroupReplayCase[]; readonly mapReplay: GroupReplayCase };
  readonly live20_21: { readonly sectorIndex: number; readonly lastTerrainShadowHourF32LE: string; readonly sourceGroup: string;
    readonly samples: readonly LiveTerrainSample[] };
  readonly materialSourceStates: Readonly<Record<string, string>>;
}

export interface TerrainSector20ConverterFixture {
  readonly source: { readonly map: { readonly sha256: string } };
  readonly sectorIndex: number;
  readonly offset: readonly [number, number];
  readonly worldBoxF32Hex: readonly string[];
  readonly intensity: { readonly times: readonly number[]; readonly previousMap: number; readonly nextMap: number; readonly previousHex: string; readonly nextHex: string };
  readonly lightCount: number;
  readonly leftOutBStaticUnflaggedCount: number;
  readonly lights: readonly { readonly exportIndex: number; readonly object: string; readonly actorClass: string; readonly fields: unknown }[];
}

export interface LiveTerrainVertex {
  readonly position: readonly [number, number, number];
  readonly normal: readonly [number, number, number];
  readonly colour0Bgra: readonly [number, number, number, number];
}

const readJson = <Value>(file: string) => JSON.parse(readFileSync(new URL(`../fixtures/db22/${file}`, import.meta.url), "utf8")) as Value;

export const readTerrainLightStateFixture = () => readJson<TerrainLightStateFixture>("terrain-light-state-db22.json");
export const readTerrainSector20ConverterFixture = () => readJson<TerrainSector20ConverterFixture>("terrain-sector20-20_21-converter.json");

export function float32ListFromHex(hex: string): number[] {
  return Array.from({ length: hex.length / 8 }, (_, index) => float32FromHex(hex.slice(index * 8, index * 8 + 8)));
}

export function liveTerrainVertex(vertexBytesHex: string): LiveTerrainVertex {
  const floats = float32ListFromHex(vertexBytesHex.slice(0, 48));
  const colour = Array.from(Buffer.from(vertexBytesHex.slice(48, 56), "hex"));
  return { position: [floats[0]!, floats[1]!, floats[2]!], normal: [floats[3]!, floats[4]!, floats[5]!], colour0Bgra: [colour[0]!, colour[1]!, colour[2]!, colour[3]!] };
}

export function argbBytesAsBgra(argbHex: string): readonly [number, number, number, number] {
  const value = Number.parseInt(argbHex.replace(/^0x/, ""), 16);
  return [value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, value >>> 24];
}

export function converterLightRecords(fixture: TerrainSector20ConverterFixture): TileLightActorRecord[] {
  return fixture.lights.map((light, position) => ({ exportIndex: light.exportIndex, object: light.object, actorClass: light.actorClass,
    fields: readLightingFields(light.fields, `lights[${position}].fields`) }));
}
