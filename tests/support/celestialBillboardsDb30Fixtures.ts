import { readFileSync } from "node:fs";
import type { DayPart } from "../../src/environment/model/nativeEnvironmentManager";

type NumberTriple = readonly [number, number, number];

interface SourcedFile {
  readonly file: string;
  readonly sha256: string;
}

export interface CelestialBillboardVertex {
  readonly xyz: NumberTriple;
  readonly uv: readonly [number, number];
  readonly diffuseARGB: string;
}

export interface CelestialBillboardFixture {
  readonly actor: string;
  readonly hour: number;
  readonly dayPart: DayPart;
  readonly envTypesAt1e4_1e5: readonly [number, number];
  readonly actorEnvType: number;
  readonly transitionHours: readonly [number, number];
  readonly activeEnvironmentTypes: readonly [number, number];
  readonly camera: { readonly axis1a0: NumberTriple; readonly axis1ac: NumberTriple; readonly origin: NumberTriple };
  readonly actorCenter: NumberTriple;
  readonly tickDrawScale: number;
  readonly drawScale3D: NumberTriple;
  readonly vertices: readonly CelestialBillboardVertex[];
  readonly modifierARGB: string | null;
  readonly stream96Hex: string;
  readonly finalBlend: { readonly mode: number; readonly lowFlags: number };
  readonly skin: string;
  readonly radius: number;
  readonly expectedColourRGBA: readonly [number, number, number, number];
}

export interface CelestialGateReplay {
  readonly billboard: "sun" | "moon";
  readonly hour: number;
  readonly actorType: number;
  readonly oldTarget: readonly [number, number];
  readonly skinCount: number;
  readonly submitted: boolean;
}

interface CelestialBillboardsDb30Fixtures {
  readonly source: { readonly report: SourcedFile; readonly manifest: SourcedFile };
  readonly actorInputs: {
    readonly phiDegrees: number;
    readonly slopeDegrees: number;
    readonly slopeSignFlipped: boolean;
    readonly sunScale: number;
    readonly moonScale: number;
    readonly drawScale: number;
    readonly drawScale3D: NumberTriple;
    readonly sizingTexture: string;
    readonly sizingTextureUSize: number;
  };
  readonly sharedSkyZone: { readonly source: SourcedFile; readonly zoneName: string; readonly tickOrder: readonly string[];
    readonly locationWords: readonly string[]; readonly location: NumberTriple };
  readonly fixtures: readonly CelestialBillboardFixture[];
  readonly gateReplays: readonly CelestialGateReplay[];
}

const fixtureFile = new URL("../fixtures/environment/celestial-billboards-db30-fixtures.json", import.meta.url);

export function readCelestialBillboardsDb30Fixtures(): CelestialBillboardsDb30Fixtures {
  return JSON.parse(readFileSync(fixtureFile, "utf8")) as CelestialBillboardsDb30Fixtures;
}

export function celestialBodyOfActor(actor: string): "sun" | "moon" {
  if (actor.startsWith("skylevel.NSun")) return "sun";
  if (actor.startsWith("skylevel.NMoon")) return "moon";
  throw new Error(`${actor} is not a shared sky celestial actor.`);
}
