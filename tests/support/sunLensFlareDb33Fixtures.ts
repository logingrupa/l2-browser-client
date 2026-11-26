import { readFileSync } from "node:fs";
import type { DayPart } from "../../src/environment/model/nativeEnvironmentManager";
import type { SunLensFlareSlot } from "../../src/environment/model/sunLensFlareElements";

type NumberTriple = readonly [number, number, number];

interface SourcedFile {
  readonly file: string;
  readonly sha256: string;
}

export interface SunLensFlareFixtureElement {
  readonly slot: number;
  readonly texture: string;
  readonly vertices: readonly { readonly xyz: NumberTriple; readonly uv: readonly [number, number]; readonly argb: string }[];
}

export interface SunLensFlareFixture {
  readonly id: "center" | "off-axis" | "occluded" | "night";
  readonly hour: number;
  readonly dayPart: DayPart;
  readonly camera: { readonly width: number; readonly height: number; readonly renderTargetSize: readonly [number, number] };
  readonly passCounts: Readonly<Record<string, number>>;
  readonly waterReflectionBetween: boolean;
  readonly projectedSun: readonly [number, number, number, number];
  readonly canvasPoint: NumberTriple | null;
  readonly trace: readonly { readonly impact: NumberTriple }[];
  readonly elements: readonly SunLensFlareFixtureElement[];
}

export interface SunLensFlareSizeControl {
  readonly id: "x87" | "zero diameter" | "negative diameter" | "missing sky";
  readonly renderTargetSize: readonly [number, number];
  readonly viewportSize: readonly [number, number];
  readonly canvasPoint: NumberTriple | null;
  readonly firstElementSignedWidth: number | null;
  readonly elementCount: number;
}

export interface SunLensFlareWaterControl {
  readonly id: "water between sky and root";
  readonly passCounts: Readonly<Record<string, number>>;
  readonly rootElements: readonly SunLensFlareFixtureElement[];
}

interface SunLensFlareDb33Fixtures {
  readonly source: { readonly report: SourcedFile; readonly manifest: SourcedFile };
  readonly skyZoneSlots: readonly SunLensFlareSlot[];
  readonly fixtures: readonly SunLensFlareFixture[];
  readonly controls: readonly (SunLensFlareSizeControl | SunLensFlareWaterControl)[];
}

const fixtureFile = new URL("../fixtures/environment/sun-lens-flare-db33-fixtures.json", import.meta.url);

export function readSunLensFlareDb33Fixtures(): SunLensFlareDb33Fixtures {
  return JSON.parse(readFileSync(fixtureFile, "utf8")) as SunLensFlareDb33Fixtures;
}

export function isSizeControl(control: SunLensFlareSizeControl | SunLensFlareWaterControl): control is SunLensFlareSizeControl {
  return "renderTargetSize" in control;
}
