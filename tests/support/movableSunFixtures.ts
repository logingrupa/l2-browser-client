import { readFileSync } from "node:fs";
import type { DayPart } from "../../src/environment/model/nativeEnvironmentManager";

type RotationTriple = readonly [pitch: number, yaw: number, roll: number];

export interface MovableSunHourFixture {
  readonly hour: number;
  readonly dayPart: DayPart;
  readonly rotation: RotationTriple;
  readonly directionHex: string;
  readonly dyn38Hex: string;
  readonly getLightColorHex: string;
  readonly d3dDiffuseOverbrightHex: string;
  readonly d3dDiffuseNormalHex: string;
}

export interface MovableSunClockFixture {
  readonly case: string;
  readonly baseHour: number;
  readonly baseRealSeconds: number;
  readonly nowRealSeconds: number;
  readonly timeRatio: number;
  readonly hour: number;
  readonly dayPart: DayPart;
}

export interface MovableSunGateFixture {
  readonly case: string;
  readonly flagsHex: string;
  readonly velocity: readonly [number, number, number];
  readonly zoneSunAffect: boolean;
  readonly traceCalled: boolean;
  readonly target: 0 | 1;
}

export interface MovableSunLiveHourFixture {
  readonly run: string;
  readonly hour: number;
  readonly rotation: RotationTriple;
  readonly directionHex: string;
  readonly dyn38Hex: string;
  readonly d3dDiffuseHex: string;
}

export interface MovableSunFixtures {
  readonly setup: { readonly isClock: boolean; readonly startTimeHours: number; readonly timeRatio: number; readonly slopeSunAngle: number;
    readonly celestialPhiDegrees: number };
  readonly receiverLayout: { readonly unlitCheck: string; readonly culledSunlight: string };
  readonly clockCases: readonly MovableSunClockFixture[];
  readonly gateCases: readonly MovableSunGateFixture[];
  readonly liveHours: readonly MovableSunLiveHourFixture[];
  readonly hours: readonly MovableSunHourFixture[];
}

const fixturePath = new URL("../fixtures/environment/movable-sun-rm32-fixtures.json", import.meta.url);

export function readMovableSunFixtures(): MovableSunFixtures {
  return JSON.parse(readFileSync(fixturePath, "utf8")) as MovableSunFixtures;
}

export function float32Hex(values: readonly number[]): string {
  return Buffer.from(Float32Array.from(values).buffer).toString("hex");
}
