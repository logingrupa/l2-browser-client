import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  createColdFogTransitionState, seedFogTransitionColourFromTarget, setFogTransitionColourTarget, setFogTransitionDuration, setFogTransitionRangeTarget,
  setFogTransitionRgbTarget, snapshotFogTransition, updateFogTransition, type FogTransitionState,
} from "../../src/environment/model/fogTransition";
import type { MutableBgraBytes } from "../../src/environment/model/nativeColourBytes";

interface FixtureState {
  readonly targetColorBGRA: readonly number[];
  readonly targetStart: number;
  readonly targetEnd: number;
  readonly oldColorBGRA: readonly number[];
  readonly oldStart: number;
  readonly oldEnd: number;
  readonly colorBGRA: readonly number[];
  readonly start: number;
  readonly end: number;
  readonly duration: number;
  readonly remaining: number;
}

interface TransitionFixture {
  readonly scenario: string;
  readonly deltaSeconds?: number;
  readonly delta?: number;
  readonly before?: FixtureState;
  readonly output: FixtureState;
}

function readFixtures(name: string): { readonly source: Record<string, unknown>; readonly fixtures: readonly TransitionFixture[] } {
  return JSON.parse(readFileSync(new URL(`../fixtures/environment/${name}`, import.meta.url), "utf8")) as { source: Record<string, unknown>; fixtures: TransitionFixture[] };
}

const rm17 = readFixtures("fog-transition-rm17-fixtures.json");
const db11 = JSON.parse(readFileSync(new URL("../fixtures/environment/main-view-fog-db11-fixtures.json", import.meta.url), "utf8")) as
  { readonly source: { readonly files: Record<string, string> }; readonly managerFixtures: readonly TransitionFixture[] };

const bgra = (channels: readonly number[]): MutableBgraBytes => [channels[0]!, channels[1]!, channels[2]!, channels[3]!];
const stateOf = (fixture: FixtureState): FogTransitionState => ({ targetColourBgra: bgra(fixture.targetColorBGRA), targetStart: fixture.targetStart,
  targetEnd: fixture.targetEnd, oldColourBgra: bgra(fixture.oldColorBGRA), oldStart: fixture.oldStart, oldEnd: fixture.oldEnd, colourBgra: bgra(fixture.colorBGRA),
  start: fixture.start, end: fixture.end, duration: fixture.duration, remaining: fixture.remaining });

function updated(fixture: TransitionFixture): FogTransitionState {
  const state = stateOf(fixture.before!);
  updateFogTransition(state, Math.fround(fixture.deltaSeconds ?? fixture.delta!));
  return state;
}

describe("RM-17 fog transition update (0x10443ad0)", () => {
  it.each(rm17.fixtures.map((fixture, index) => [index, fixture.scenario, fixture] as const))("matches native fixture %i (%s) in place", (_, __, fixture) => {
    expect(updated(fixture)).toEqual(stateOf(fixture.output));
  });

  it("restarts from the current tuple only through SnapshotCurrent; setting a duration or a target never restarts", () => {
    const midway = stateOf(rm17.fixtures.find(fixture => fixture.scenario === "restart-mid-transition")!.before!);
    const before = structuredClone(midway);
    setFogTransitionColourTarget(midway, [200, 50, 30, 0]);
    setFogTransitionRangeTarget(midway, 1000, 5000);
    setFogTransitionDuration(midway, 1);
    expect([midway.oldColourBgra, midway.remaining]).toEqual([before.oldColourBgra, before.remaining]);
    snapshotFogTransition(midway);
    expect([midway.oldColourBgra, midway.oldStart, midway.oldEnd, midway.remaining]).toEqual([before.colourBgra, before.start, before.end, 1]);
  });
});

describe("DB-11 fog manager start and snap (ctor 0x104447c0, Update 0x10443ad0)", () => {
  const managerFixtures = db11.managerFixtures.filter(fixture => fixture.before !== undefined);

  it("pins the REA manager fixtures by sha256", () => {
    expect(db11.source.files["combination/native-state-fixtures.json"]).toBe("a1a441b2f0d22a7f4a26fe5dc4bdb1bda451e46d6c4b88970fd704893db305c8");
    expect(managerFixtures.map(fixture => fixture.scenario)).toEqual(["fresh-local", "fresh-local", "fresh-local", "fresh-local", "fresh-local", "overshoot", "overshoot"]);
  });

  it.each(managerFixtures.map((fixture, index) => [index, fixture.scenario, fixture] as const))("replays manager fixture %i (%s)", (_, __, fixture) => {
    expect(updated(fixture)).toEqual(stateOf(fixture.output));
  });

  it("starts cold at BGRA 0,0,0,255 with the preset target, a 0..0 current range and FogSpeed both as duration and remaining", () => {
    expect(createColdFogTransitionState(8192, 20480, 1)).toEqual({ targetColourBgra: [0, 0, 0, 255], targetStart: 8192, targetEnd: 20480,
      oldColourBgra: [0, 0, 0, 255], oldStart: 0, oldEnd: 0, colourBgra: [0, 0, 0, 255], start: 0, end: 0, duration: 1, remaining: 1 });
  });

  it("replays fresh-terrain-empty-list: the first terrain frame copies the haze RGB into old and current colour and keeps the cold range", () => {
    const fixture = db11.managerFixtures.find(entry => entry.scenario === "fresh-terrain-empty-list")!;
    const state = createColdFogTransitionState(8192, 20480, 1);
    setFogTransitionRgbTarget(state, 188, 203, 224);
    seedFogTransitionColourFromTarget(state);
    updateFogTransition(state, 0);
    expect(state).toEqual(stateOf(fixture.output));
  });

  it("snaps on !(remaining > 0), so a NaN remaining also snaps and copies all four bytes, while an interpolating frame keeps the current alpha", () => {
    const state = createColdFogTransitionState(100, 15000, 1);
    setFogTransitionColourTarget(state, [107, 100, 84, 0]);
    updateFogTransition(state, Math.fround(1 / 60));
    expect(state.colourBgra).toEqual([1, 1, 1, 255]);
    state.remaining = Number.NaN;
    updateFogTransition(state, 0);
    expect([state.colourBgra, state.start, state.end, state.remaining]).toEqual([[107, 100, 84, 0], 100, 15000, 0]);
  });
});
