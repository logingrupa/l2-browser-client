import {
  footstepNotifyBankProperties, type FootstepNotifyBankProperty, type FootstepNotifyContext, type FootstepNotifyRow,
} from "../../src/audio/nativeFootstepNotifyRule";
import { defaultPhysicsVolume } from "../../src/runtime/footstepNotifyContext";

export const servedFootstepVolume = 250;
export const servedFootstepRadius = 30;

export type FootstepBankNames = Readonly<Record<FootstepNotifyBankProperty, readonly string[]>>;

export function syntheticFootstepBanks(nameOf: (property: FootstepNotifyBankProperty, slot: number) => string = (property, slot) => `StepSound.${property}.${slot}`): FootstepBankNames {
  const banks = {} as Record<FootstepNotifyBankProperty, readonly string[]>;
  for (const property of footstepNotifyBankProperties) banks[property] = [0, 1, 2].map(slot => nameOf(property, slot));
  return banks;
}

export function syntheticFootstepNotifyRow(banks: FootstepBankNames = syntheticFootstepBanks(), patch: Partial<FootstepNotifyRow> = {}): FootstepNotifyRow {
  return { volume: servedFootstepVolume, radius: servedFootstepRadius, random: null, sound: null, banks, ...patch };
}

export function terrainFootstepContext(patch: Partial<FootstepNotifyContext> = {}): FootstepNotifyContext {
  return { moveByte: 1, boots: null, base: { kind: "terrain", actor: "TerrainInfo0" }, footVolume: defaultPhysicsVolume, bodyVolume: defaultPhysicsVolume,
    decoGrassCount: 0, isLocalPawn: true, stepSoundNames: () => null, ...patch };
}

export const moveByteOfTestGait = (gait: "walk" | "run") => gait === "walk" ? 0 : 1;
