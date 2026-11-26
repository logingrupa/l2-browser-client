import { readFileSync } from "node:fs";
import type { NativeEnvironmentBlend } from "../../src/environment/model/nativeEnvironmentManager";
import type { RgbBytes } from "../../src/environment/model/sampleNativeTimeTables";
import type { SkyEnvironmentSection } from "../../src/environment/model/nativeEnvironmentTypeTables";

export interface TransitionFixtureRow {
  readonly scenario: string;
  readonly realElapsedSeconds: number;
  readonly startHour: number;
  readonly endHour: number;
  readonly peakHour: number;
  readonly terminalWeight: number;
  readonly savedTerminalWeight: number;
  readonly weight: number;
  readonly timeout: number;
  readonly oldType: number;
  readonly targetType: number;
  readonly persistentOldType: number;
  readonly persistentTargetType: number;
  readonly hour: number;
  readonly consumer: SkyEnvironmentSection;
  readonly value: RgbBytes;
  readonly inputs: { readonly baseRgb: RgbBytes; readonly targetRgb: RgbBytes; readonly oldRgb: RgbBytes };
}

export interface TransitionScenarioDefinition {
  readonly name: string;
  readonly startHour: number;
  readonly callback: string;
  readonly arguments: readonly number[];
  readonly realElapsedSeconds: readonly number[];
}

interface InferredSource {
  readonly status: "inferred";
  readonly source: { readonly file: string; readonly sha256: string; readonly lines: string };
}

export interface NestedBoundaryFixture {
  readonly id: "nested-byte-truncation-before-peak" | "at-peak-discards-old";
  readonly hour: number;
  readonly base: RgbBytes;
  readonly target: RgbBytes;
  readonly old: RgbBytes;
  readonly savedTerminalWeight: number;
  readonly weight: number;
  readonly value: RgbBytes;
  readonly inputs: InferredSource & { readonly oldType: number; readonly targetType: number; readonly transitionPeak: number };
}

export interface ScalarBoundaryFixture {
  readonly id: "scalar-missing-target" | "scalar-missing-old" | "scalar-missing-base";
  readonly oldType: number;
  readonly targetType: number;
  readonly value: RgbBytes;
  readonly inputs: InferredSource & { readonly hour: number; readonly transitionPeak: number; readonly oldWeight: number; readonly weight: number;
    readonly section: "SkyBoxColor"; readonly absentTypes: readonly number[] };
}

export type BoundaryFixture = NestedBoundaryFixture | ScalarBoundaryFixture;

export interface LoadedSkyTable {
  readonly environmentType: number;
  readonly section: SkyEnvironmentSection;
  readonly num: number;
  readonly rows: readonly (readonly [time: number, red: number, green: number, blue: number])[];
}

interface SourcedFile {
  readonly file: string;
  readonly sha256: string;
}

export interface EnvironmentTransitionDb10Fixtures {
  readonly report: SourcedFile;
  readonly transition: { readonly source: SourcedFile; readonly scenarios: { readonly definitions: readonly TransitionScenarioDefinition[] };
    readonly fixtures: readonly TransitionFixtureRow[] };
  readonly boundary: { readonly source: SourcedFile; readonly fixtures: readonly BoundaryFixture[] };
  readonly loadedSkyTables: { readonly source: SourcedFile; readonly tables: readonly LoadedSkyTable[] };
}

const fixtureFile = new URL("../fixtures/environment/environment-transition-db10-fixtures.json", import.meta.url);

export function readEnvironmentTransitionDb10Fixtures(): EnvironmentTransitionDb10Fixtures {
  return JSON.parse(readFileSync(fixtureFile, "utf8")) as EnvironmentTransitionDb10Fixtures;
}

export function isNestedBoundaryFixture(fixture: BoundaryFixture): fixture is NestedBoundaryFixture {
  return "base" in fixture;
}

export function transitionFixtureBlend(row: TransitionFixtureRow): NativeEnvironmentBlend {
  return { oldType: row.oldType, targetType: row.targetType, weight: row.weight, oldWeight: row.savedTerminalWeight, transitionPeak: row.peakHour };
}

export function redSkyTransitionRow(realElapsedSeconds: number, consumer: SkyEnvironmentSection): TransitionFixtureRow {
  const row = readEnvironmentTransitionDb10Fixtures().transition.fixtures.find(candidate => candidate.scenario.startsWith("red-sky-")
    && candidate.realElapsedSeconds === realElapsedSeconds && candidate.consumer === consumer);
  if (row === undefined) throw new Error(`No DB-10 red sky fixture at ${realElapsedSeconds} s for ${consumer}.`);
  return row;
}
