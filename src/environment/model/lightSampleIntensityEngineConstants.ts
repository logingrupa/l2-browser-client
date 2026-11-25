import { confirmedInterludeConstantRow } from "../../shared/referenceConstant";

const ordinaryLightingReport = "RM-19 ordinary-static-lighting.json ba506eea, sampler-part.json d3a4ca6b, claim audit verified-ordinary-static-lighting.md";
const effectBranchesReport = "DB-21 effect-branches.json 909089e1 (REA commit b597f2b6), 354 controlled x86 replay cases";
const engineConstant = (report: string, virtualAddress: string, byteOffset: number, bytesHex: string, use: string) =>
  `${report}; Engine.dll 4dd2f63c constant ${virtualAddress} (file offset ${byteOffset}, bytes ${bytesHex}); ${use}`;
const effectBranch = (label: string, body: string) => `${effectBranchesReport}; effectLabels names it ${label} and replays its SampleIntensity 0x10670640 body ${body} in 59 cases`;

export const LIGHT_SAMPLE_INTENSITY_CONSTANTS = {
  pointLightEffect: confirmedInterludeConstantRow("light-sample-intensity.point-light-effect", 0,
    `${ordinaryLightingReport}; the 94 SampleIntensity 0x10670640 fixtures replay effect 0 through the PointAttenuation 0x10670550 body`),
  nonIncidenceLightEffect: confirmedInterludeConstantRow("light-sample-intensity.non-incidence-light-effect", 13, effectBranch("NonIncidence", "0x106707af")),
  cylinderLightEffect: confirmedInterludeConstantRow("light-sample-intensity.cylinder-light-effect", 17, effectBranch("Cylinder", "0x106706da")),
  quadraticNonIncidenceLightEffect: confirmedInterludeConstantRow("light-sample-intensity.quadratic-non-incidence-light-effect", 20,
    effectBranch("QuadraticNonIncidence", "0x1067086b")),
  pointFalloffCubicScale: confirmedInterludeConstantRow("light-sample-intensity.point-falloff-cubic-scale", 2,
    engineConstant(ordinaryLightingReport, "0x1085b788", 5614472, "0000000000000040", "PointAttenuation 0x10670550 fld at 0x106705a4 scales u * u * u and the final product")),
  pointFalloffSquareScale: confirmedInterludeConstantRow("light-sample-intensity.point-falloff-square-scale", 3,
    engineConstant(ordinaryLightingReport, "0x10853b28", 5582632, "0000000000000840", "PointAttenuation fmul at 0x106705b6 scales u * u")),
  pointFalloffOffset: confirmedInterludeConstantRow("light-sample-intensity.point-falloff-offset", 1,
    engineConstant(ordinaryLightingReport, "0x10852238", 5576248, "000000000000f03f", "PointAttenuation fadd at 0x106705c2 closes 2u^3 - 3u^2 + 1")),
  coneUnitScale: confirmedInterludeConstantRow("light-sample-intensity.cone-unit-scale", 0.00390625,
    engineConstant(ordinaryLightingReport, "0x108b3060", 5973088, "000000000000703f", "SampleIntensity 0x10670640 fmul at 0x10670a56 turns LightCone into 1 - LightCone / 256 after fld1 at 0x10670a5c")),
  nonIncidenceBias: confirmedInterludeConstantRow("light-sample-intensity.non-incidence-bias", 1.0199999809265137,
    engineConstant(effectBranchesReport, "0x108dd860", 6147168, "00000080eb51f03f",
      "the promoted f32 1.02; NonIncidence 0x106707af fsubr at 0x10670840 forms K - d / R and QuadraticNonIncidence 0x1067086b fsubr at 0x106708ef forms K - Q / R^2")),
  sunlightIncidenceScale: confirmedInterludeConstantRow("light-sample-intensity.sunlight-incidence-scale", -2,
    engineConstant(effectBranchesReport, "0x108a8110", 5928208, "00000000000000c0", "Sunlight 0x10670658 fmul at 0x106706b0 scales the recomputed direction . N, the static directional term RM-10 runtime-lighting-rm10.json cd6fbb66 also cites")),
  cylinderAttenuationFloor: confirmedInterludeConstantRow("light-sample-intensity.cylinder-attenuation-floor", 0,
    engineConstant(effectBranchesReport, "0x10854b60", 5586784, "0000000000000000", "Cylinder 0x106706da fcom at 0x10670774 keeps the XY attenuation only above it, else fldz")),
} as const;
