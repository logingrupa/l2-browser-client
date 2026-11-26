import { direct3dDirectionalLight, type Direct3dLightRecord } from "./direct3dLightRecordFill";
import type { RgbaBytes } from "./nativeColourBytes";
import { SKINNED_ACTOR_LIGHTING_CONSTANTS } from "./skinnedActorLightingConstants";

export type Float4Register = [number, number, number, number];

export interface SkinningVertexShaderRegisters {
  readonly pointPositions: readonly Float4Register[];
  readonly pointDiffuse: readonly Float4Register[];
  readonly pointAttenuations: readonly Float4Register[];
  readonly sunDirection: Float4Register;
  readonly sunDiffuse: Float4Register;
  readonly ambient: Float4Register;
}

export type CommittedSkinningLightSlot = Direct3dLightRecord | null;

const { ambientByteScale, direct3dSlotCount } = SKINNED_ACTOR_LIGHTING_CONSTANTS;
const f32 = Math.fround;
const disabledSlotDiffuse: Float4Register = [0, 0, 0, 1];
const absentDirectionalDiffuse: Float4Register = [0, 0, 0, 1];

const zeroRegisters = (): Float4Register[] => Array.from({ length: direct3dSlotCount.value }, () => [0, 0, 0, 0]);

export function createSkinningVertexShaderRegisters(): SkinningVertexShaderRegisters {
  return { pointPositions: zeroRegisters(), pointDiffuse: zeroRegisters(), pointAttenuations: zeroRegisters(), sunDirection: [0, 0, 0, 0],
    sunDiffuse: [0, 0, 0, 0], ambient: [0, 0, 0, 0] };
}

function write(register: Float4Register, values: readonly [number, number, number, number]): void {
  for (let component = 0; component < register.length; component += 1) register[component] = f32(values[component]!);
}

export function uploadSkinningLightRegisters(registers: SkinningVertexShaderRegisters, committedSlots: readonly CommittedSkinningLightSlot[], ambient: RgbaBytes): void {
  if (committedSlots.length !== direct3dSlotCount.value) throw new Error(`The skinning upload reads ${direct3dSlotCount.value} committed light slots, not ${committedSlots.length}.`);
  let directional = false;
  committedSlots.forEach((record, slot) => {
    if (record === null) { write(registers.pointDiffuse[slot]!, disabledSlotDiffuse); return; }
    if (record.type === direct3dDirectionalLight) {
      directional = true;
      write(registers.sunDirection, [record.direction[0], record.direction[1], record.direction[2], 0]);
      write(registers.sunDiffuse, record.diffuse);
      return;
    }
    write(registers.pointPositions[slot]!, [record.position[0], record.position[1], record.position[2], 0]);
    write(registers.pointDiffuse[slot]!, record.diffuse);
    write(registers.pointAttenuations[slot]!, [record.attenuation[0], record.attenuation[1], record.range, 0]);
  });
  if (!directional) write(registers.sunDiffuse, absentDirectionalDiffuse);
  write(registers.ambient, [ambient[0] / ambientByteScale.value, ambient[1] / ambientByteScale.value, ambient[2] / ambientByteScale.value, 0]);
}

export function copySkinningVertexShaderRegistersInto(target: SkinningVertexShaderRegisters, source: SkinningVertexShaderRegisters): void {
  const copyEach = (targets: readonly Float4Register[], sources: readonly Float4Register[]) => targets.forEach((register, slot) => register.splice(0, 4, ...sources[slot]!));
  copyEach(target.pointPositions, source.pointPositions);
  copyEach(target.pointDiffuse, source.pointDiffuse);
  copyEach(target.pointAttenuations, source.pointAttenuations);
  copyEach([target.sunDirection, target.sunDiffuse, target.ambient], [source.sunDirection, source.sunDiffuse, source.ambient]);
}
