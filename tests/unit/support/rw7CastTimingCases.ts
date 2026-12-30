export const rw7CastTimingCasesSource = "rea-deliveries/20261230-cast-timing-rw7 cases.json sha256 d578d5bbe0942a03b54c6c8177cf3648f8cb0e82ad7ddcf98f90e4cf78bbf4d5";

export interface Rw7CastTimingCaseAgent {
  readonly name: string;
  readonly flyingTimeSeconds: number;
}

export interface Rw7CastTimingCase {
  readonly magicType: number;
  readonly agent: Rw7CastTimingCaseAgent | null;
  readonly castSpeedRate: number;
  readonly hitTimeSeconds: number;
  readonly hitOffsetSeconds: number;
  readonly slices: readonly string[];
  readonly loopSlice: number | null;
  readonly rate: number;
  readonly tweenSeconds: number;
  readonly duesSeconds: readonly number[];
  readonly shotDueSeconds: number;
}

export const rw7CastTimingCases = {
  "type 1, one slice": {magicType: 1, agent: null, castSpeedRate: 1, hitTimeSeconds: 3, hitOffsetSeconds: 0.15, slices: ["SpAtk01_1HS_MFighter"], loopSlice: null, rate: 0.3484277129173279, tweenSeconds: 0.20000000298023224, duesSeconds: [4.696389675140381], shotDueSeconds: 2.8499999046325684},
  "type 2, one slice": {magicType: 2, agent: null, castSpeedRate: 1, hitTimeSeconds: 3, hitOffsetSeconds: 0.4, slices: ["SpAtk01_1HS_MFighter"], loopSlice: null, rate: 0.3847222626209259, tweenSeconds: 0.20000000298023224, duesSeconds: [4.272202014923096], shotDueSeconds: 2.5999999046325684},
  "type 11, one slice": {magicType: 11, agent: null, castSpeedRate: 1, hitTimeSeconds: 3, hitOffsetSeconds: 0.15, slices: ["SpAtk01_1HS_MFighter"], loopSlice: null, rate: 0.3484277129173279, tweenSeconds: 0.20000000298023224, duesSeconds: [4.696389675140381], shotDueSeconds: 2.8499999046325684},
  "type 14, one slice": {magicType: 14, agent: null, castSpeedRate: 1, hitTimeSeconds: 3, hitOffsetSeconds: 2, slices: ["SpAtk01_1HS_MFighter"], loopSlice: null, rate: 1.1541668176651, tweenSeconds: 0.20000000298023224, duesSeconds: [1.5574005842208862], shotDueSeconds: 0.9999999403953552},
  "type 3, one slice": {magicType: 3, agent: null, castSpeedRate: 1, hitTimeSeconds: 3, hitOffsetSeconds: 0, slices: ["SpAtk01_1HS_MFighter"], loopSlice: null, rate: 0.32976192235946655, tweenSeconds: 0.20000000298023224, duesSeconds: [4.950902462005615], shotDueSeconds: 3},
  "type 1, one slice, cast speed 2": {magicType: 1, agent: null, castSpeedRate: 2, hitTimeSeconds: 3, hitOffsetSeconds: 0.15, slices: ["SpAtk01_1HS_MFighter"], loopSlice: null, rate: 0.3484277129173279, tweenSeconds: 0.20000000298023224, duesSeconds: [4.696389675140381], shotDueSeconds: 2.8499999046325684},
  "row 5073, type 2 with agent": {magicType: 2, agent: {name: "SkillVisualEffect Skill.el.1177", flyingTimeSeconds: 0.4000000059604645}, castSpeedRate: 1, hitTimeSeconds: 1.5, hitOffsetSeconds: 0.4000000059604645, slices: ["SpAtk01_1HS_MFighter"], loopSlice: null, rate: 1.0259259939193726, tweenSeconds: 0.20000000298023224, duesSeconds: [1.7270758152008057], shotDueSeconds: 1.100000023841858},
  "row 1403, type 11": {magicType: 11, agent: {name: "SkillVisualEffect Skill.it.2013", flyingTimeSeconds: 0}, castSpeedRate: 1, hitTimeSeconds: 6, hitOffsetSeconds: 0.15, slices: ["CastLong_MFighter", "CastEnd_MFighter", "MagicThrow_MFighter"], loopSlice: 1, rate: 1, tweenSeconds: 0.20000000298023224, duesSeconds: [3.9299144744873047, 5.246581554412842, 6.779914855957031], shotDueSeconds: 5.746581554412842},
  "row 5110, type 14": {magicType: 14, agent: null, castSpeedRate: 1, hitTimeSeconds: 4, hitOffsetSeconds: 2, slices: ["SpAtk01_1HS_MFighter"], loopSlice: null, rate: 0.5129629969596863, tweenSeconds: 0.20000000298023224, duesSeconds: [3.2541515827178955], shotDueSeconds: 2},
  "row 345, type 7 with agent 0.4": {magicType: 7, agent: {name: "SkillVisualEffect Skill.at.345", flyingTimeSeconds: 0.4000000059604645}, castSpeedRate: 1, hitTimeSeconds: 1.5, hitOffsetSeconds: 0.4000000059604645, slices: ["SpAtk03_1HS_MFighter"], loopSlice: null, rate: 0.9222221970558167, tweenSeconds: 0.20000000298023224, duesSeconds: [1.8626506328582764], shotDueSeconds: 1.100000023841858},
  "row 3167, type 2 with agent 0": {magicType: 2, agent: {name: "SkillVisualEffect Skill.el.1235", flyingTimeSeconds: 0}, castSpeedRate: 1, hitTimeSeconds: 4, hitOffsetSeconds: 0.15, slices: ["CastMid_MFighter", "CastEnd_MFighter", "MagicThrow_MFighter"], loopSlice: 1, rate: 1, tweenSeconds: 0.20000000298023224, duesSeconds: [1.9541125297546387, 3.2707791328430176, 4.804112434387207], shotDueSeconds: 3.7707791328430176},
  "row 1177, hit 4000, cast speed 1.0": {magicType: 2, agent: null, castSpeedRate: 1, hitTimeSeconds: 4, hitOffsetSeconds: 0.4, slices: ["CastMid_MFighter", "CastEnd_MFighter", "Magicshot_MFighter"], loopSlice: 1, rate: 1, tweenSeconds: 0.20000000298023224, duesSeconds: [1.9486110210418701, 3.01527738571167, 4.548610687255859], shotDueSeconds: 3.51527738571167},
  "row 1177, hit 4000, cast speed 0.5": {magicType: 2, agent: null, castSpeedRate: 0.5, hitTimeSeconds: 4, hitOffsetSeconds: 0.4, slices: ["CastMid_MFighter", "CastEnd_MFighter", "Magicshot_MFighter"], loopSlice: 1, rate: 0.7291667461395264, tweenSeconds: 0.4000000059604645, duesSeconds: [2.7928569316864014, 2.7928569316864014, 4.895713806152344], shotDueSeconds: 3.4785711765289307},
  "row 1177, hit 4000, cast speed 2.0": {magicType: 2, agent: null, castSpeedRate: 2, hitTimeSeconds: 4, hitOffsetSeconds: 0.4, slices: ["CastMid_MFighter", "CastEnd_MFighter", "Magicshot_MFighter"], loopSlice: 1, rate: 2, tweenSeconds: 0.10000000149011612, duesSeconds: [0.9743055105209351, 3.307638645172119, 4.074305534362793], shotDueSeconds: 3.557638645172119},
  "row 1177, hit 1500, cast speed 1.0": {magicType: 2, agent: null, castSpeedRate: 1, hitTimeSeconds: 1.5, hitOffsetSeconds: 0.4, slices: ["CastMid_MFighter", "CastEnd_MFighter", "Magicshot_MFighter"], loopSlice: 1, rate: 2.592592716217041, tweenSeconds: 0.20000000298023224, duesSeconds: [0.7834415435791016, 0.7834415435791016, 1.3748700618743896], shotDueSeconds: 0.9762986898422241},
  "row 1177, hit 1500, cast speed 2.0": {magicType: 2, agent: null, castSpeedRate: 2, hitTimeSeconds: 1.5, hitOffsetSeconds: 0.4, slices: ["CastMid_MFighter", "CastEnd_MFighter", "Magicshot_MFighter"], loopSlice: 1, rate: 2.3333334922790527, tweenSeconds: 0.10000000149011612, duesSeconds: [0.7649350166320801, 0.7649350166320801, 1.4220777750015259], shotDueSeconds: 0.9792206883430481},
  "swap in one slice": {magicType: 3, agent: null, castSpeedRate: 1, hitTimeSeconds: 1.08, hitOffsetSeconds: 0, slices: ["SpAtk01_1HS_MFighter"], loopSlice: null, rate: 1.0492424964904785, tweenSeconds: 0.20000000298023224, duesSeconds: [1.6931407451629639], shotDueSeconds: 1.0800000429153442},
  "swap in slice 0 of 3": {magicType: 2, agent: null, castSpeedRate: 1, hitTimeSeconds: 4, hitOffsetSeconds: 0.4, slices: ["CastMid_MFighter", "CastEnd_MFighter", "Magicshot_MFighter"], loopSlice: 1, rate: 1, tweenSeconds: 0.20000000298023224, duesSeconds: [1.9486110210418701, 3.01527738571167, 4.548610687255859], shotDueSeconds: 3.51527738571167},
} as const satisfies Record<string, Rw7CastTimingCase>;

export type Rw7CastTimingCaseRow = keyof typeof rw7CastTimingCases;

export const castSpeedRateOfCaseRow1177CastSpeed1 = rw7CastTimingCases["row 1177, hit 4000, cast speed 1.0"].castSpeedRate;

export const rw7Q9PseudocodeZeroOffsetAgentMagicType = 3;
export const rw7Q9PseudocodeZeroOffsetSeconds = 0;
