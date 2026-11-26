import { confirmedInterludeConstantRow } from "../../shared/referenceConstant";

const billboardReport = "DB-30 celestial-billboards-db30/db30.json 69f6e03a (manifest 04049f05)";
const sunDrawer = "sun billboard drawer 0x10656c50 (DB-30 pseudo 0x10656c50.c)";
const moonDrawer = "moon billboard drawer 0x10656160 (DB-30 pseudo 0x10656160.c)";

export const CELESTIAL_BILLBOARD_CONSTANTS = {
  sunHours: confirmedInterludeConstantRow("celestial-billboard.sun-hours", { drawnFrom: 5, drawnUntil: 1 },
    `${billboardReport} claim sun-gate: ${sunDrawer} 0x10656c98 fld qword [0x10891850] (the 5.0 of environment.sun-theta) and 0x10656cab fld1, each fcomp the double manager hour +0x134, so the sun draws when hour >= 5 or hour <= 1, before the Skins.Num test at 0x10656cba`),
  moonHours: confirmedInterludeConstantRow("celestial-billboard.moon-hours", { drawnUntil: 7, drawnFrom: 23 },
    `${billboardReport} claim moon-gate: ${moonDrawer} compares the double manager hour +0x134 with the 7.0 double at 0x10891840 (environment.moon-theta) and fld qword [0x108d96f0] at 0x106561bb (bytes dd05f0968d10), the 23.0 of moon.gates[5], so the moon draws when hour <= 7 or hour >= 23`),
  sunNightSamples: confirmedInterludeConstantRow("celestial-billboard.sun-night-samples", {
    dawnAfter: 5, dawnBefore: 7, dawnSampleHour: 6, midnightAfter: 0, midnightBefore: 1, midnightSampleHour: 23,
  }, `${billboardReport} claims dawn and night with DB-31 env-color-getters-db31/db31.json 5eaa51fd sunBillboard: in day part 3 (+0x130) ${sunDrawer} samples GetSunColor (vtable +0xe4) at fld dword [0x10854bb0] 6.0 (0x106570d3) for 5 < hour < 7, at fld dword [0x108ac9cc] 23.0 (0x1065711f) for 0 < hour < 1, and writes black otherwise; other day parts sample the float32 manager hour (claim sun-color 0x10656fc9)`),
  halfExtentDivisor: confirmedInterludeConstantRow("celestial-billboard.half-extent-divisor", 2,
    `${billboardReport} claims sun-half and divide: ${sunDrawer} 0x10656da0 fld dword [0x10884cf0] into Core FVector::operator/ 0x1010c6d0, which stores the float32 reciprocal then multiplies each component; ${moonDrawer} does the same`),
  moonFade: confirmedInterludeConstantRow("celestial-billboard.moon-fade", { settledAlpha: 255, alphaScale: 255 },
    `${billboardReport} claims moon-fade and moon-material-alpha: ${moonDrawer} keeps the 0xff local (3.57331e-43) while +0x1e5 == +0x1e4, else p = float32(delta / (end - start)) with delta = float32(f32 hour - +0x1c8), plus hoursPerDay 0x1085ada0 inside the float32 numerator when negative, then 0x10656292 takes 1 - p for the +0x1e4 type, fmul qword [0x10853b38] (environment.byte-maximum) and _ftol2 0x107a6660 with no clamp; the low byte goes to the vertex alpha (0x1065655a) and the ColorModifier FColor 0xAAFFFFFF (0x106566a7)`),
} as const;
