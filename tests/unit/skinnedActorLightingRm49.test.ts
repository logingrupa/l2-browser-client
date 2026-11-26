import { describe, expect, it } from "vitest";
import {
  direct3dDirectionalLight, direct3dLightRecordBytes, direct3dPointLight, fillDirect3dDirectionalLightRecord, fillDirect3dLightRecord,
} from "../../src/environment/model/direct3dLightRecordFill";
import { renderDataAmbient } from "../../src/environment/model/meshLightingTerms";
import { actorAmbientSubLightBlendUnportedReason, type ActorAmbientResult } from "../../src/environment/model/nativeEnvironmentColours";
import type { NativePlane } from "../../src/environment/model/nativePlane";
import { combinedSkeletalRenderSphere, rootShiftedReceiverSphere } from "../../src/environment/model/skeletalReceiverSphere";
import { skinnedActorAmbient } from "../../src/environment/model/skinnedActorAmbient";
import { direct3dAcceptedSubmissions, skinnedActorLightSubmissions } from "../../src/environment/model/skinnedActorLightBinding";
import { SKINNED_ACTOR_LIGHTING_CONSTANTS } from "../../src/environment/model/skinnedActorLightingConstants";
import {
  createSkinningVertexShaderRegisters, uploadSkinningLightRegisters, type CommittedSkinningLightSlot, type SkinningVertexShaderRegisters,
} from "../../src/environment/model/skinningVertexShaderRegisters";
import { direct3dLightRecordFromBytesHex } from "../support/staticMeshHardwareLightingFixtures";
import { float32Bits, readRm49Fixtures, registerBytesHex, type Rm49Sample } from "../support/skinnedActorLightingRm49Fixtures";
import { skinningVertexShaderDiffuse } from "../support/skinningVertexShaderReference";

const rm49 = readRm49Fixtures();
const { overbrightLighting, worldLightColourType } = SKINNED_ACTOR_LIGHTING_CONSTANTS;
const sampleName = (sample: Rm49Sample) => `${sample.location} ${String(sample.hour).padStart(2, "0")}:00`;
const bytesOfPackedColour = (packed: string) => { const value = Number.parseInt(packed, 16); return [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff, value >>> 24]; };

function committedSlotsOf(sample: Rm49Sample): CommittedSkinningLightSlot[] {
  return sample.committedLights.map(slot => slot.enabled === 1 ? direct3dLightRecordFromBytesHex(slot.bytesLE) : null);
}

const staleOutdoorAttenuationRegister = "c229";
const attenuationComponentsHexLength = 16;

function withoutUncapturedStaleAttenuation(sample: Rm49Sample, bits: Readonly<Record<string, string>>): Record<string, string> {
  if (sample.location !== "outdoor") return { ...bits };
  return { ...bits, [staleOutdoorAttenuationRegister]: bits[staleOutdoorAttenuationRegister]!.slice(attenuationComponentsHexLength) };
}

function registerFileBits(registers: SkinningVertexShaderRegisters): Record<string, string> {
  const rows: [string, readonly number[]][] = [
    ...registers.pointPositions.map((register, slot): [string, readonly number[]] => [`c${210 + slot}`, register]),
    ...registers.pointDiffuse.map((register, slot): [string, readonly number[]] => [`c${218 + slot}`, register]),
    ...registers.pointAttenuations.map((register, slot): [string, readonly number[]] => [`c${226 + slot}`, register]),
    ["c251", registers.sunDirection], ["c252", registers.sunDiffuse], ["c253", registers.ambient]];
  return Object.fromEntries(rows.map(([name, register]) => [name, registerBytesHex(register)]));
}

describe("RM-49 skinning vertex shader register file (D3DDrv 0x10034f30)", () => {
  it("replays the four Greater Musveren draws in capture order and reproduces c210..c233 and c251..c253 bit for bit, outdoor c229 Atten0/Atten1 aside", () => {
    expect(rm49.samples.map(sampleName)).toEqual(rm49.drawOrder);
    const registers = createSkinningVertexShaderRegisters();
    for (const sample of rm49.samples) {
      uploadSkinningLightRegisters(registers, committedSlotsOf(sample), bytesOfPackedColour(sample.ambientCall) as [number, number, number, number]);
      expect(withoutUncapturedStaleAttenuation(sample, registerFileBits(registers)), sampleName(sample))
        .toEqual(withoutUncapturedStaleAttenuation(sample, sample.registerBits));
    }
  });

  it("matches the registers.tsv text of every light, sun and ambient register at all four draws, outdoor c229 Atten0/Atten1 aside", () => {
    const registers = createSkinningVertexShaderRegisters();
    for (const sample of rm49.samples) {
      uploadSkinningLightRegisters(registers, committedSlotsOf(sample), bytesOfPackedColour(sample.ambientCall) as [number, number, number, number]);
      for (const [name, text] of Object.entries(sample.registersTsv)) {
        const values = Array.from(new Float32Array(Uint8Array.from(Buffer.from(registerFileBits(registers)[name]!, "hex")).buffer));
        const expected = text.split(" ").map(value => Math.fround(Number(value)));
        const compared = sample.location === "outdoor" && name === staleOutdoorAttenuationRegister ? 2 : 0;
        expect(values.slice(compared), `${sampleName(sample)} ${name}`).toEqual(expected.slice(compared));
      }
    }
  });

  it("leaves the outdoor c229 Atten0/Atten1 from a Light494 fill of an uncaptured draw between the placements, which no captured draw rewrites", () => {
    const indoorNoon = rm49.samples[1]!, outdoorMidnight = rm49.samples[2]!, outdoorNoon = rm49.samples[3]!;
    expect(outdoorMidnight.registerBits.c229).toBe(outdoorNoon.registerBits.c229);
    expect(outdoorMidnight.registerBits.c229).not.toBe(indoorNoon.registerBits.c229);
    expect(outdoorMidnight.registerBits.c213).toBe(indoorNoon.registerBits.c213);
    expect(outdoorMidnight.committedLights.every(slot => slot.slot !== 3 || slot.type === direct3dDirectionalLight)).toBe(true);
  });

  it("keeps the indoor Light494 point in c213, c221 and c229 (range 2025) when outdoor slot 3 turns directional, and writes the sun to c251 and c252", () => {
    const outdoorNoon = rm49.samples.find(sample => sample.location === "outdoor" && sample.hour === 12)!;
    expect(outdoorNoon.committedLights[3]!.type).toBe(direct3dDirectionalLight);
    expect(outdoorNoon.registersTsv.c213).toBe("18285.1152 112938.656 -6330.46143 0");
    expect(outdoorNoon.registersTsv.c221).toBe("0.197354347 0.240818724 0.359138429 1");
    expect(outdoorNoon.registersTsv.c229!.split(" ")[2]).toBe("2025");
    const fresh = createSkinningVertexShaderRegisters();
    uploadSkinningLightRegisters(fresh, committedSlotsOf(outdoorNoon), [75, 75, 75, 255]);
    expect(fresh.pointDiffuse[3]).toEqual([0, 0, 0, 0]);
    expect(fresh.sunDiffuse.map(Math.fround)).toEqual(direct3dLightRecordFromBytesHex(outdoorNoon.committedLights[3]!.bytesLE).diffuse.map(Math.fround));
  });

  it("writes (0, 0, 0, 1) to the diffuse of a disabled slot and to c252 without a directional slot, leaving c251 as it was", () => {
    const registers = createSkinningVertexShaderRegisters();
    registers.sunDirection.splice(0, 4, 0.5, 0.25, -1, 0);
    uploadSkinningLightRegisters(registers, Array<CommittedSkinningLightSlot>(8).fill(null), [0, 0, 0, 255]);
    expect(registers.pointDiffuse.every(register => register.join() === "0,0,0,1")).toBe(true);
    expect(registers.sunDiffuse).toEqual([0, 0, 0, 1]);
    expect(registers.sunDirection).toEqual([0.5, 0.25, -1, 0]);
  });

  it("refuses a committed light list that is not the eight D3D slots", () => {
    expect(() => uploadSkinningLightRegisters(createSkinningVertexShaderRegisters(), [null], [0, 0, 0, 0])).toThrow("8 committed light slots");
  });
});

describe("RM-49 world light fill: colour category 0, scale 1 under the actor overbright row 0x106dda1d", () => {
  it("reads overbright EnableLighting arg 3 = 1 and colour category 0 from their own rows", () => {
    expect(overbrightLighting.value).toBe(true);
    expect(worldLightColourType.value).toBe(0);
    expect(rm49.samples.every(sample => sample.lightCalls.every(call => call.colorType === 0 && call.scale === 1))).toBe(true);
  });

  for (const sample of rm49.samples) {
    it(`fills the ${sampleName(sample)} slots ${sample.slotLights.join(", ")} fresh to the receiver sphere and matches each committed D3DLIGHT9 record`, () => {
      sample.sources.forEach((source, slot) => {
        const committed = sample.committedLights[slot]!;
        const isSun = source.name.endsWith("NMovableSunLight0");
        const record = isSun
          ? fillDirect3dDirectionalLightRecord({ direction: source.direction, colour: source.colour }, worldLightColourType.value, overbrightLighting.value)
          : fillDirect3dLightRecord({ effect: 0, position: source.position, direction: source.direction, radius: source.radius, colour: source.colour },
            worldLightColourType.value, overbrightLighting.value, sample.receiverSphere);
        const filled = "status" in record ? record : { status: "filled" as const, record };
        if (filled.status !== "filled") throw new Error(`${source.name} has a zero fill profile`);
        expect(filled.record.type).toBe(isSun ? direct3dDirectionalLight : direct3dPointLight);
        expect(Buffer.from(direct3dLightRecordBytes(filled.record)).toString("hex"), `${sampleName(sample)} slot ${slot} ${source.name}`).toBe(committed.bytesLE);
      });
    });
  }

  it("halves point RGB and takes 0.875 of the directional RGB: Light494 0.394709 -> 0.197354, noon sun 0.515332 -> 0.450915", () => {
    const indoor = rm49.samples[0]!, outdoorNoon = rm49.samples[3]!;
    expect(float32Bits(Math.fround(indoor.sources[3]!.colour[0] * 0.5))).toBe(float32Bits(Number(indoor.registersTsv.c221!.split(" ")[0])));
    expect(Math.fround(Math.fround(Math.fround(outdoorNoon.sources[3]!.colour[0] * 0.25) * 3.5))).toBe(Math.fround(Number(outdoorNoon.registersTsv.c252!.split(" ")[0])));
  });
});

describe("RM-49 actor ambient (0x106ddab6..0x106ddb86) into c253", () => {
  it("draws [ActorAmbient] >> 1 with alpha 255 for the sun-affected outdoor draws and the packed render data colour for the indoor ones", () => {
    for (const sample of rm49.samples) {
      const zone = sample.zoneAmbientVector.map(Math.fround);
      const cached = renderDataAmbient([[zone[0]!, zone[1]!, zone[2]!, 0]], sample.ambientGlow, 0);
      if (cached.status !== "resolved") throw new Error(cached.reason);
      expect(Number.parseInt(sample.cachedAmbient, 16)).toBe((cached.value[2] << 16) | (cached.value[1] << 8) | cached.value[0]);
      const hourly: ActorAmbientResult = sample.hourlyRGB === null ? { status: "unresolved", reason: actorAmbientSubLightBlendUnportedReason }
        : { status: "resolved", value: sample.hourlyRGB };
      const ambient = skinnedActorAmbient(sample.sunAffect, hourly, cached.value);
      if (ambient.status !== "resolved") throw new Error(ambient.reason);
      expect(ambient.branch).toBe(sample.sunAffect ? "hourly-actor-ambient" : "render-data-ambient");
      expect(ambient.colour).toEqual(bytesOfPackedColour(sample.ambientCall));
    }
  });

  it("uploads c253 = (R, G, B) / 255 with W 0 for each ambient-fog.json hour", () => {
    for (const fixture of rm49.ambientFixtures) {
      const registers = createSkinningVertexShaderRegisters();
      const ambient = skinnedActorAmbient(true, { status: "resolved", value: fixture.sourceRgb }, [0, 0, 0, 0]);
      if (ambient.status !== "resolved") throw new Error(ambient.reason);
      expect(ambient.colour).toEqual(bytesOfPackedColour(fixture.packedAmbient));
      uploadSkinningLightRegisters(registers, Array<CommittedSkinningLightSlot>(8).fill(null), ambient.colour);
      expect(registers.ambient.map(float32Bits)).toEqual(fixture.c253Bits);
    }
  });

  it("keeps a sun-affected actor visibly unresolved while the hourly colour is, and never falls back to the zone colour", () => {
    expect(skinnedActorAmbient(true, { status: "unresolved", reason: actorAmbientSubLightBlendUnportedReason }, [40, 40, 40, 0]))
      .toEqual({ status: "unresolved", reason: actorAmbientSubLightBlendUnportedReason });
  });
});

describe("RM-49 bind loop 0x106dda40 and pawn slots 0x106ddbe5 (receiver.json bindFixtures)", () => {
  for (const fixture of rm49.bindFixtures) {
    it(`submits the ${fixture.id} world and pawn lights in native order and slots`, () => {
      const world = fixture.worldKindsInListOrder.map(kind => ({ kind }));
      const pawn = fixture.pawnArrayPresent.map((present, index) => present ? { pawnIndex: index } : null);
      const submissions = skinnedActorLightSubmissions(world, fixture.maxLights, pawn);
      expect(submissions.map(submission => [submission.source, submission.listIndex, submission.slot])).toEqual(fixture.expectedCalls);
      expect(direct3dAcceptedSubmissions(submissions).every(submission => submission.slot < 8)).toBe(true);
    });
  }

  it("drops the saturated pawn light at slot 8 in both D3D setters", () => {
    const saturated = rm49.bindFixtures.find(fixture => fixture.id === "saturated")!;
    const submissions = skinnedActorLightSubmissions(saturated.worldKindsInListOrder.map(kind => ({ kind })), saturated.maxLights, [{ pawnIndex: 0 }]);
    expect(direct3dAcceptedSubmissions(submissions).map(submission => submission.source)).toEqual(Array(8).fill("world"));
  });

  it("reads MaxLights 4, bUseDynamicLights and LineagePawn bUnlitCheck from the shipped class default tags", () => {
    expect(rm49.classDefaultTags.map(tag => [tag.class, tag.property, tag.value])).toEqual([
      ["Engine.Actor", "bUseDynamicLights", true], ["Engine.Actor", "MaxLights", 4], ["LineageWarrior.LineagePawn", "bUnlitCheck", true]]);
    expect(rm49.samples.every(sample => sample.maxLights === 4 && sample.slotLights.length === 4)).toBe(true);
  });
});

describe("RM-49 skeletal receiver sphere (0x10687dcf..0x10687ecd)", () => {
  for (const sample of rm49.samples) {
    it(`shifts the ${sampleName(sample)} bounds sphere centre by the root bone offset and keeps radius 58.4140625`, () => {
      const offset = [0, 1, 2].map(axis => Math.fround(sample.receiverSphere[axis]! - sample.boundsSphere[axis]!));
      const root: [number, number, number] = [sample.position[0] + offset[0]!, sample.position[1] + offset[1]!, sample.position[2] + offset[2]!];
      expect(rootShiftedReceiverSphere(sample.boundsSphere, root, sample.position)).toEqual(sample.receiverSphere);
      expect(sample.boundsSphere[3]).toBe(58.4140625);
    });
  }

  it("places the bounds sphere at the live mesh centre offset (-2.875, 0, -12.18) from Location on both placements", () => {
    for (const sample of rm49.samples) {
      expect(Math.fround(sample.boundsSphere[0] - sample.position[0])).toBe(-2.875);
      expect(sample.boundsSphere[1] - sample.position[1]).toBe(0);
      expect(Math.fround(sample.boundsSphere[2] - sample.position[2])).toBeCloseTo(-12.1763, 3);
    }
  });

  it("combines base and submesh spheres into the midpoint of their axis extents with half the largest span", () => {
    const single: NativePlane = [10, 20, 30, 5];
    expect(combinedSkeletalRenderSphere([single])).toEqual(single);
    expect(combinedSkeletalRenderSphere([[0, 0, 0, 1], [10, 0, 0, 1]])).toEqual([5, 0, 0, 6]);
    expect(() => combinedSkeletalRenderSphere([])).toThrow("none was given");
  });
});

describe("RM-49 FSkinningVertexShader per-vertex diffuse (d4bb0036, instructions 102..132)", () => {
  const registersWith = (slot: { position: readonly number[]; diffuse: readonly number[]; attenuation: readonly number[] }) => {
    const registers = createSkinningVertexShaderRegisters();
    registers.pointPositions[0]!.splice(0, 4, ...slot.position);
    registers.pointDiffuse[0]!.splice(0, 4, ...slot.diffuse);
    registers.pointAttenuations[0]!.splice(0, 4, ...slot.attenuation);
    for (let other = 1; other < 8; other += 1) registers.pointPositions[other]!.splice(0, 4, 1e9, 0, 0, 0);
    return registers;
  };

  it("lights a vertex exactly at the range (inclusive) and not one unit beyond it", () => {
    const registers = registersWith({ position: [100, 0, 0, 0], diffuse: [0.5, 0.5, 0.5, 1], attenuation: [1, 0, 100, 0] });
    expect(skinningVertexShaderDiffuse(registers, [0, 0, 0], [1, 0, 0])[0]).toBeCloseTo(0.5, 6);
    expect(skinningVertexShaderDiffuse(registers, [-1, 0, 0], [1, 0, 0])[0]).toBe(0);
  });

  it("treats a zero attenuation denominator as one and ignores the A2 term and spot cone", () => {
    const registers = registersWith({ position: [10, 0, 0, 0], diffuse: [0.25, 0, 0, 1], attenuation: [0, 0, 100, 0] });
    expect(skinningVertexShaderDiffuse(registers, [0, 0, 0], [1, 0, 0])[0]).toBeCloseTo(0.25, 6);
  });

  it("adds the directional term max(0, N . -c251) * c252 and c253 after the light loop, then saturates", () => {
    const registers = registersWith({ position: [1e9, 0, 0, 0], diffuse: [0, 0, 0, 1], attenuation: [0, 0, 0, 0] });
    registers.sunDirection.splice(0, 4, 0, 0, -1, 0);
    registers.sunDiffuse.splice(0, 4, 0.875, 0.875, 0.875, 0);
    registers.ambient.splice(0, 4, 0.5, 0.1, 0, 0);
    expect(skinningVertexShaderDiffuse(registers, [0, 0, 0], [0, 0, 2])).toEqual([1, 0.975, 0.875]);
  });

  it("draws ambient only at a zero skinned normal per RM-51: no light term, oD0.rgb = c253 bit for bit (Kel Mahum Archer vertex 63, 3e20a0a1)", () => {
    const registers = registersWith({ position: [10, 0, 0, 0], diffuse: [0.5, 0.5, 0.5, 1], attenuation: [1, 0, 100, 0] });
    registers.sunDirection.splice(0, 4, 0, 0, -1, 0);
    registers.sunDiffuse.splice(0, 4, 0.875, 0.875, 0.875, 0);
    const liveAmbient = Math.fround(40 / 255);
    registers.ambient.splice(0, 4, liveAmbient, liveAmbient, liveAmbient, 0);
    expect(SKINNED_ACTOR_LIGHTING_CONSTANTS.zeroNormalDirection.value).toEqual([0, 0, 0]);
    expect(skinningVertexShaderDiffuse(registers, [0, 0, 0], [0, 0, 0]).map(float32Bits)).toEqual(["3e20a0a1", "3e20a0a1", "3e20a0a1"]);
    expect(skinningVertexShaderDiffuse(registers, [0, 0, 0], [1, 0, 1])[0]).toBeGreaterThan(liveAmbient);
    registers.ambient.splice(0, 3, 0.125, 0.375, 0.625);
    expect(skinningVertexShaderDiffuse(registers, [0, 0, 0], [0, 0, 0])).toEqual([0.125, 0.375, 0.625]);
  });

  it("gives the stale outdoor c213 Light494 point nothing at the outdoor placement, 5085 units past its 2025 range", () => {
    const registers = createSkinningVertexShaderRegisters();
    for (const sample of rm49.samples) {
      uploadSkinningLightRegisters(registers, committedSlotsOf(sample), bytesOfPackedColour(sample.ambientCall) as [number, number, number, number]);
    }
    const outdoorNoon = rm49.samples[3]!;
    const onlyStaleSlot = createSkinningVertexShaderRegisters();
    onlyStaleSlot.pointPositions.forEach((register, slot) => register.splice(0, 4, ...(slot === 3 ? registers.pointPositions[3]! : [1e9, 0, 0, 0])));
    onlyStaleSlot.pointDiffuse[3]!.splice(0, 4, ...registers.pointDiffuse[3]!);
    onlyStaleSlot.pointAttenuations[3]!.splice(0, 4, ...registers.pointAttenuations[3]!);
    expect(skinningVertexShaderDiffuse(onlyStaleSlot, outdoorNoon.receiverSphere.slice(0, 3) as unknown as [number, number, number], [0, 0, 1])).toEqual([0, 0, 0]);
  });
});
