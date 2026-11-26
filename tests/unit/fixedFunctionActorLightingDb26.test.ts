import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { nativeWeightsSourceFile, readNativeSectionKinds, type ActorSectionKind } from "../../src/assets/native/nativeSectionKinds";
import { actorSectionLightingRoute } from "../../src/assets/native/nativeSkeletalMaterials";
import {
  direct3dDirectionalLight, direct3dLightRecordBytes, direct3dPointLight, direct3dSpotLight, fillDirect3dDirectionalLightRecord, type Direct3dLightRecord,
} from "../../src/environment/model/direct3dLightRecordFill";
import {
  FIXED_FUNCTION_ACTOR_LIGHTING_CONSTANTS, fixedFunctionActorGlobalAmbient, fixedFunctionActorLightDiffuse, type Direct3dMaterial, type FixedFunctionActorLights,
} from "../../src/environment/model/fixedFunctionActorLighting";
import { fixedFunctionDiffuseSum, fixedFunctionVertexColour } from "../../src/environment/model/fixedFunctionVertexLighting";
import type { NativeVector3 } from "../../src/environment/model/lightmapRebuild/lightmapRebuildTypes";
import type { RgbaBytes } from "../../src/environment/model/nativeColourBytes";
import { nativeDrawLightingStates } from "../../src/environment/model/nativeDrawLightingStates";
import { skinnedActorAmbient } from "../../src/environment/model/skinnedActorAmbient";
import { SKINNED_ACTOR_LIGHTING_CONSTANTS } from "../../src/environment/model/skinnedActorLightingConstants";
import { createSkinningVertexShaderRegisters, uploadSkinningLightRegisters } from "../../src/environment/model/skinningVertexShaderRegisters";
import {
  createFixedFunctionActorLightUniformArrays, writeFixedFunctionActorLightUniformArrays,
} from "../../src/materials/ue2/babylon/fixedFunctionActorVertexLighting";
import { direct3dLightRecordFromBytesHex } from "../support/staticMeshHardwareLightingFixtures";
import { float32Bits, readRm49Fixtures } from "../support/skinnedActorLightingRm49Fixtures";

interface Db26FixedLight {
  readonly slot: string;
  readonly enableHR: string;
  readonly enabled?: string;
  readonly d3dLight9?: string;
  readonly diffuseRGBA?: readonly string[];
  readonly directionXYZ?: readonly string[];
}

interface Db26FixedState {
  readonly D3DRS_LIGHTING: string;
  readonly D3DRS_AMBIENT: string;
  readonly D3DRS_COLORVERTEX: string;
  readonly materialSources: Readonly<Record<"diffuse" | "specular" | "ambient" | "emissive", string>>;
  readonly D3DMATERIAL9: { readonly bytes: string };
  readonly lights: readonly Db26FixedLight[];
}

interface Db26StagedPackage {
  readonly catalogId: string;
  readonly parts: readonly { readonly sourceObject: string; readonly softSections: readonly { readonly numFaces: number }[];
    readonly rigidSections: readonly { readonly numFaces: number }[] }[];
}

const fixtureUrl = (name: string) => new URL(`../fixtures/db26/${name}`, import.meta.url);
const sources = JSON.parse(readFileSync(fixtureUrl("sources.json"), "utf8")) as { readonly files: Readonly<Record<string, string>>;
  readonly stagedSectionKinds: readonly Db26StagedPackage[] };
const summary = JSON.parse(readFileSync(fixtureUrl("frame-summary.json"), "utf8")) as { readonly nullVSFixedStates: Readonly<Record<string, Db26FixedState>> };
const [header, ...lines] = readFileSync(fixtureUrl("actor-draws.tsv"), "utf8").trimEnd().split(/\r?\n/);
const columns = header!.split("\t");
const draws = lines.map(line => Object.fromEntries(line.split("\t").map((value, index) => [columns[index]!, value])) as Readonly<Record<string, string>>);
const fighterDraws = draws.filter(draw => draw.actor === "20_20.MFighter0");
const rigidDraws = (target: string) => fighterDraws.filter(draw => draw.target === target && draw.VS === "null");
const worldState = summary.nullVSFixedStates["0x00000001"]!, shadowState = summary.nullVSFixedStates["0x00000000"]!;
const partName = (sourceObject: string) => sourceObject.split(".").at(-1)!;
const hexWord = (value: number) => `0x${(value >>> 0).toString(16).padStart(8, "0")}`;
const { direct3dSlotCount, overbrightLighting, worldLightColourType } = SKINNED_ACTOR_LIGHTING_CONSTANTS;

function stagedSectionKindOf(sourceObject: string): ActorSectionKind | null {
  for (const staged of sources.stagedSectionKinds) {
    if (!staged.parts.some(part => part.sourceObject === sourceObject)) continue;
    const files = new Map([[nativeWeightsSourceFile, new TextEncoder().encode(JSON.stringify({ parts: staged.parts }))]]);
    return readNativeSectionKinds({ files })(partName(sourceObject));
  }
  return null;
}

function stagedFaceCounts(sourceObject: string): readonly number[] {
  const part = sources.stagedSectionKinds.flatMap(staged => staged.parts).find(candidate => candidate.sourceObject === sourceObject)!;
  return [...part.softSections, ...part.rigidSections].map(section => section.numFaces);
}

function committedSlotsOf(state: Db26FixedState): (Direct3dLightRecord | null)[] {
  return state.lights.map(light => light.enabled === "0x00000080" ? direct3dLightRecordFromBytesHex(light.d3dLight9!) : null);
}

function packedArgb(ambient: RgbaBytes): string {
  return hexWord(((ambient[3] << 24) | (ambient[0] << 16) | (ambient[1] << 8) | ambient[2]) >>> 0);
}

function direct3dMaterialBytesHex(material: Direct3dMaterial): string {
  const view = new DataView(new ArrayBuffer(68));
  [...material.diffuse, ...material.ambient, ...material.specular, ...material.emissive, material.power].forEach((value, index) => view.setFloat32(index * 4, value, true));
  return Buffer.from(view.buffer).toString("hex");
}

function bytesHex(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("hex");
}

function referenceVertexColour(lights: FixedFunctionActorLights, worldPosition: NativeVector3, worldNormal: NativeVector3): NativeVector3 {
  const records = lights.committedSlots.filter((record): record is Direct3dLightRecord => record !== null)
    .map(record => ({ ...record, diffuse: fixedFunctionActorLightDiffuse(record) }));
  return fixedFunctionVertexColour([0, 0, 0], fixedFunctionActorGlobalAmbient(lights.ambient), fixedFunctionDiffuseSum(records, worldPosition, worldNormal));
}

const noonAmbient = (() => {
  const noon = readRm49Fixtures().ambientFixtures.find(fixture => fixture.hour === 12)!;
  const ambient = skinnedActorAmbient(true, { status: "resolved", value: noon.sourceRgb }, [0, 0, 0, 0]);
  if (ambient.status !== "resolved") throw new Error(ambient.reason);
  return ambient.colour;
})();
const worldLights: FixedFunctionActorLights = { committedSlots: committedSlotsOf(worldState), ambient: noonAmbient };
const sunRecord = worldLights.committedSlots[0]!;

describe("DB-26 rigid actor draws (stock 20_20 frame, RTX 4090, MFighter0)", () => {
  it("keeps the copied actor-draws.tsv and frame-summary.json at their manifest hashes", () => {
    for (const [name, digest] of Object.entries(sources.files)) expect(createHash("sha256").update(readFileSync(fixtureUrl(name))).digest("hex"), name).toBe(digest);
  });

  it("routes every staged MFighter0 section by its LOD section kind: smooth to the skinning shader, rigid face, hair and sword to fixed-function", () => {
    const routed = fighterDraws.filter(draw => draw.target === "back buffer").map(draw => {
      const section = stagedSectionKindOf(draw.geometry!);
      return [draw.geometry, draw.sectionKind, draw.VS, section === null ? null : actorSectionLightingRoute(section).route];
    });
    expect(routed).toEqual([
      ["Fighter.MFighter_m000_f", "rigid", "null", "fixed-function"],
      ["Fighter.MFighter_m001_b", "smooth", "FSkinningVertexShader", "skinning-vertex-shader"],
      ["Fighter.MFighter_m001_l", "smooth", "FSkinningVertexShader", "skinning-vertex-shader"],
      ["Fighter.MFighter_m001_u", "smooth", "FSkinningVertexShader", "skinning-vertex-shader"],
      ["Fighter.MFighter_m001_g", "smooth", "FSkinningVertexShader", "skinning-vertex-shader"],
      ["Fighter.MFighter_m000_m00_bh", "rigid", "null", "fixed-function"],
      ["Fighter.MFighter_m000_m00_ah", "rigid", "null", "fixed-function"],
      ["LineageWeapons.small_sword_m00_wp", "attached rigid", "null", "fixed-function"],
      ["LineageWeapons.small_shield_m00_sh", "attached rigid", "null", null],
      ["LineageWeapons.small_shield_m00_sh", "attached rigid", "null", null],
    ]);
    for (const draw of fighterDraws.filter(candidate => stagedSectionKindOf(candidate.geometry!) !== null)) {
      expect(stagedFaceCounts(draw.geometry!), draw.ordinal).toContain(Number(draw.primitiveCount));
    }
  });

  it("names a part missing from the sidecar and a model without one, and refuses a malformed section list", () => {
    const staged = sources.stagedSectionKinds[0]!;
    const sectionKindOf = readNativeSectionKinds({ files: new Map([[nativeWeightsSourceFile, new TextEncoder().encode(JSON.stringify({ parts: staged.parts }))]]) });
    expect(sectionKindOf("small_shield_m00_sh")).toEqual({ kind: "unresolved", reason: "actor-section-kind-unmapped" });
    expect(readNativeSectionKinds({ files: new Map() })("MFighter_m000_f")).toEqual({ kind: "unresolved", reason: "actor-section-kind-unstaged" });
    const mixed = { parts: [{ sourceObject: "Fixture.Mixed", softSections: [{ numFaces: 2 }], rigidSections: [{ numFaces: 1 }] }] };
    expect(readNativeSectionKinds({ files: new Map([[nativeWeightsSourceFile, new TextEncoder().encode(JSON.stringify(mixed))]]) })("Mixed"))
      .toEqual({ kind: "unresolved", reason: "actor-section-kind-unmapped" });
    const malformed = { parts: [{ sourceObject: "Fixture.Broken", softSections: [{ numFaces: "many" }] }] };
    expect(() => readNativeSectionKinds({ files: new Map([[nativeWeightsSourceFile, new TextEncoder().encode(JSON.stringify(malformed))]]) }))
      .toThrow("Native weights source part Fixture.Broken has an invalid softSections list.");
  });

  it("reproduces the captured world draw state of each of the six MFighter0 rigid back-buffer draws from the actor's committed slots and ambient", () => {
    const worldDraws = rigidDraws("back buffer");
    expect(worldDraws.map(draw => [draw.ordinal, draw.fixedStateId, draw.D3DRS_LIGHTING, draw.D3DRS_AMBIENT])).toEqual(
      ["0x00000168", "0x0000016d", "0x0000016e", "0x0000016f", "0x00000170", "0x00000171"].map(ordinal => [ordinal, "0x00000001", "0x00000001", "0xff4b4b4b"]));
    const actorState = nativeDrawLightingStates.actor;
    expect(hexWord(Number(actorState.deviceLighting))).toBe(worldState.D3DRS_LIGHTING);
    expect(hexWord(Number(actorState.colourVertex))).toBe(worldState.D3DRS_COLORVERTEX);
    expect(packedArgb(worldLights.ambient)).toBe(worldState.D3DRS_AMBIENT);
    expect(direct3dMaterialBytesHex(FIXED_FUNCTION_ACTOR_LIGHTING_CONSTANTS.material.value)).toBe(worldState.D3DMATERIAL9.bytes);
    expect(worldState.materialSources).toEqual({ diffuse: "0x00000002", specular: "0x00000000", ambient: "0x00000002", emissive: "0x00000001" });
    expect(worldLights.committedSlots).toHaveLength(direct3dSlotCount.value);
    expect(worldLights.committedSlots.flatMap((record, slot) => record === null ? [] : [slot])).toEqual([0]);
    expect(sunRecord.type).toBe(direct3dDirectionalLight);
    expect(bytesHex(direct3dLightRecordBytes(sunRecord))).toBe(worldState.lights[0]!.d3dLight9);
    expect(worldState.lights.slice(1, 4).map(light => [light.enableHR, light.enabled])).toEqual(Array(3).fill(["0x00000000", "0x00000000"]));
    expect(worldState.lights.slice(4).map(light => light.enableHR)).toEqual(Array(4).fill("0x8876086c"));
  });

  it("fills the RM-49 outdoor noon NMovableSunLight0 to the same slot 0 diffuse bits under category 0 and the actor overbright row", () => {
    const outdoorNoon = readRm49Fixtures().samples.find(sample => sample.location === "outdoor" && sample.hour === 12)!;
    const sun = outdoorNoon.sources.find(source => source.name.endsWith("NMovableSunLight0"))!;
    const filled = fillDirect3dDirectionalLightRecord(sun, worldLightColourType.value, overbrightLighting.value);
    expect(filled.diffuse.map(float32Bits)).toEqual(worldState.lights[0]!.diffuseRGBA!.map(word => word.slice(2)));
    expect(sunRecord.direction.map(float32Bits)).toEqual(worldState.lights[0]!.directionXYZ!.map(word => word.slice(2)));
  });

  it("packs the committed slots into the fixed-function uniforms without changing a bit, slots 1 to 7 disabled, and feeds c253 and the global ambient from one byte value", () => {
    const arrays = createFixedFunctionActorLightUniformArrays();
    writeFixedFunctionActorLightUniformArrays(arrays, worldLights);
    expect(arrays.diffuse.slice(0, 4).map(value => float32Bits(Math.fround(value)))).toEqual(worldState.lights[0]!.diffuseRGBA!.map(word => word.slice(2)));
    expect(arrays.direction.slice(0, 3).map(value => float32Bits(Math.fround(value)))).toEqual(worldState.lights[0]!.directionXYZ!.map(word => word.slice(2)));
    expect(arrays.coneType.filter((_, index) => index % 4 === 3)).toEqual([direct3dDirectionalLight, 0, 0, 0, 0, 0, 0, 0]);
    const registers = createSkinningVertexShaderRegisters();
    uploadSkinningLightRegisters(registers, worldLights.committedSlots, worldLights.ambient);
    expect(arrays.globalAmbient.asArray().slice(0, 3)).toEqual(registers.ambient.slice(0, 3));
    expect(arrays.globalAmbient.x).toBe(Math.fround(75 / 255));
    expect(() => writeFixedFunctionActorLightUniformArrays(arrays, { ...worldLights, committedSlots: worldLights.committedSlots.slice(1) }))
      .toThrow("reads 8 committed light slots, not 7");
  });

  it("lights a normal facing the sun to sat(75/255 + 0.450915) and a normal facing away to the ambient alone, alpha 1 from the white material", () => {
    const towardSun: NativeVector3 = [-sunRecord.direction[0], -sunRecord.direction[1], -sunRecord.direction[2]];
    const length = Math.hypot(...towardSun), unitTowardSun: NativeVector3 = [towardSun[0] / length, towardSun[1] / length, towardSun[2] / length];
    const ambient = Math.fround(75 / 255), sunDiffuse = sunRecord.diffuse[0];
    referenceVertexColour(worldLights, [0, 0, 0], unitTowardSun).forEach(channel => expect(channel).toBeCloseTo(Math.min(ambient + sunDiffuse, 1), 6));
    expect(referenceVertexColour(worldLights, [0, 0, 0], [-unitTowardSun[0], -unitTowardSun[1], -unitTowardSun[2]])).toEqual([ambient, ambient, ambient]);
    expect(FIXED_FUNCTION_ACTOR_LIGHTING_CONSTANTS.material.value.diffuse[3]).toBe(1);
  });

  it("adds every enabled directional slot where the skin registers keep only the last one", () => {
    const secondSun: Direct3dLightRecord = { ...sunRecord, direction: [0, 0, -1] };
    const twoSuns: FixedFunctionActorLights = { committedSlots: [sunRecord, secondSun, ...Array<null>(6).fill(null)], ambient: [0, 0, 0, 255] };
    const registers = createSkinningVertexShaderRegisters();
    uploadSkinningLightRegisters(registers, twoSuns.committedSlots, twoSuns.ambient);
    expect(registers.sunDirection.slice(0, 3)).toEqual([0, 0, -1]);
    const normal: NativeVector3 = [0, 0, 1];
    const facing = Math.max(-(sunRecord.direction[2] / Math.hypot(...sunRecord.direction)), 0);
    expect(referenceVertexColour(twoSuns, [0, 0, 0], normal)[0]).toBeCloseTo(sunRecord.diffuse[0] * (1 + facing), 6);
  });

  it("attenuates a point slot with all three D3D terms, drops it past its range and cones a spot slot", () => {
    const point: Direct3dLightRecord = { type: direct3dPointLight, diffuse: [1, 1, 1, 1], specular: [0, 0, 0, 0], ambient: [0, 0, 0, 0], position: [0, 0, 10],
      direction: [0, 0, 0], range: 20, falloff: 0, attenuation: [1, 0.1, 0.01], theta: 0, phi: 0 };
    const lit = (record: Direct3dLightRecord, position: NativeVector3) => referenceVertexColour({ committedSlots: [record, ...Array<null>(7).fill(null)], ambient: [0, 0, 0, 255] },
      position, [0, 0, 1])[0];
    expect(lit(point, [0, 0, 0])).toBeCloseTo(1 / (1 + 0.1 * 10 + 0.01 * 100), 12);
    expect(lit(point, [0, 0, -15])).toBe(0);
    const spot: Direct3dLightRecord = { ...point, type: direct3dSpotLight, direction: [0, 0, -1], theta: 0, phi: Math.PI / 4 };
    expect(lit(spot, [0, 0, 0])).toBeCloseTo(lit(point, [0, 0, 0]), 12);
    expect(lit(spot, [10, 0, 0])).toBe(0);
  });

  it("draws the six shadow-bitmap rigid draws with lighting, ambient and lights off, which the port names as unported shadow bitmaps", () => {
    const shadowDraws = rigidDraws("shadow bitmap");
    expect(shadowDraws.map(draw => [draw.fixedStateId, draw.D3DRS_LIGHTING, draw.D3DRS_AMBIENT])).toEqual(Array(6).fill(["0x00000000", "0x00000000", "0x00000000"]));
    expect([shadowState.D3DRS_LIGHTING, shadowState.D3DRS_AMBIENT, shadowState.lights.filter(light => light.enabled === "0x00000080").length]).toEqual(["0x00000000", "0x00000000", 0]);
    expect(shadowState.D3DMATERIAL9.bytes).toBe(worldState.D3DMATERIAL9.bytes);
  });
});
