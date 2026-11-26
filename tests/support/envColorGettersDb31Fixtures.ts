import { readFileSync } from "node:fs";

interface SourcedFile {
  readonly file: string;
  readonly sha256: string;
}

export interface EnvColorGetterFixture {
  readonly section: "SunColor" | "MoonColor" | "TerrainAmbient";
  readonly getter: string;
  readonly case: string;
  readonly hour: number;
  readonly oldType: number;
  readonly targetType: number;
  readonly peak: number;
  readonly oldWeight: number;
  readonly weight: number;
  readonly expectedRgba: readonly [number, number, number, number];
}

interface EnvColorGettersDb31Fixtures {
  readonly source: { readonly report: SourcedFile; readonly manifest: SourcedFile };
  readonly fixtures: readonly EnvColorGetterFixture[];
  readonly billboardCheck: readonly { readonly hour: number; readonly colorArgb: string }[];
}

const fixtureFile = new URL("../fixtures/environment/env-color-getters-db31-fixtures.json", import.meta.url);

export function readEnvColorGettersDb31Fixtures(): EnvColorGettersDb31Fixtures {
  return JSON.parse(readFileSync(fixtureFile, "utf8")) as EnvColorGettersDb31Fixtures;
}
