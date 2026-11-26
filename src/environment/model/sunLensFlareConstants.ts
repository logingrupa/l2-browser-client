import { confirmedInterludeConstantRow } from "../../shared/referenceConstant";

const lensFlareReport = "DB-33 sun-lens-flare-db33/db33.json 0b5ab93d (manifest c2b25f94), pseudo 0x10657c00.c e0cde7c5";
const engineConstant = (virtualAddress: string, byteOffset: number) => `Engine.dll 4dd2f63c constant ${virtualAddress} (file offset ${byteOffset})`;

export const SUN_LENS_FLARE_CONSTANTS = {
  elementWidthFactor: confirmedInterludeConstantRow("sun-lens-flare.element-width-factor", 0.30000001192092896,
    `${lensFlareReport} claims mirror and size-base: the binary64 ${engineConstant("0x108ab680", 5942912)} multiplies the float32 viewport width (+0x94) at 0x10657eeb before _ftol2 0x107a6660 to the unit width`),
  elementWidthCapFactor: confirmedInterludeConstantRow("sun-lens-flare.element-width-cap-factor", 0.4000000059604645,
    `${lensFlareReport} claims mirror and size-cap: the binary64 ${engineConstant("0x108ac430", 5945392)} multiplies the float32 viewport width at 0x10657edb before _ftol2, and claim size 0x10657f99-0x10657fa0 keeps the smaller signed diameter`),
  vertexArgb: confirmedInterludeConstantRow("sun-lens-flare.vertex-argb", 0xffffffff,
    `${lensFlareReport} claim white: 0x10657fd6 fld1 stores 1.0 to all four FPlane components before FColor 0x1030dd23`),
} as const;
