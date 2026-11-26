import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { TEXTURE_COORDINATE_CONSTANTS } from "../../src/materials/ue2/model/constants/textureCoordinateConstants";
import { appFrandUnit, createTexModifierStates, stepTexOscillatorJitterAxis } from "../../src/materials/ue2/model/texModifierStates";
import { createRandomStream } from "../../src/shared/random";

interface JitterReferenceExample {
  readonly desc: string;
  readonly initLastSu: number;
  readonly su: number;
  readonly phase: number;
  readonly expectedRolls: number;
  readonly expectedLastSu: number;
}

const rm48 = JSON.parse(readFileSync(new URL("../fixtures/environment/actor-material-clock-rm48-fixtures.json", import.meta.url), "utf8")) as {
  readonly source: { readonly files: Record<string, string> };
  readonly texOscillatorJitter: { readonly stateFields: readonly string[]; readonly appFrand: string; readonly vAxisBug: string;
    readonly sameTimeMultipleCalls: string; readonly coldHiddenReentry: string; readonly referenceExamples: readonly JitterReferenceExample[] };
};
const jitter = rm48.texOscillatorJitter;
const amplitude = Math.fround(0.3);

function countedRandomSource() {
  const randomSource = createRandomStream(11);
  return { randomSource, rolls: vi.spyOn(randomSource, "nextUint32") };
}

describe("TexOscillator OT_Jitter state (RM-48 modifier-state.json)", () => {
  it("pins the delivery and the per-object state the port keeps", () => {
    expect(rm48.source.files["modifier-state.json"]).toBe("c6c34c6915f33d45f0d112b0281cd41a7c50d68f61afd46f68c5c683e07cc1a1");
    expect(jitter.stateFields).toEqual(["LastSu (+0x5a8)", "LastSv (+0x5ac)", "CurrentUJitter (+0x5b0)", "CurrentVJitter (+0x5b4)"]);
    expect(TEXTURE_COORDINATE_CONSTANTS.oscillatorJitterState).toMatchObject({ id: "uv.oscillator-jitter-state", status: "confirmed-interlude",
      value: { randomShift: 16, randomMask: 0x7fff, randomDivisor: 32767, rollThreshold: 1 } });
    expect(TEXTURE_COORDINATE_CONSTANTS.oscillatorJitterState.interludeEvidence).toMatch(/0x105df7f7.*0x105df9b5.*0x1012d800/);
    expect(jitter.appFrand).toMatch(/\(holdrand>>16\)&0x7fff\) and divides by 32767\.0/);
  });

  it.each(jitter.referenceExamples.map(example => [example.desc, example] as const))("replays %s", (_description, example) => {
    const { randomSource, rolls } = countedRandomSource();
    const state = { lastSu: Math.fround(example.initLastSu), lastSv: 0, currentUJitter: 0, currentVJitter: 0 };
    const drawn = stepTexOscillatorJitterAxis(state, { axis: "U", cycles: example.su, phase: example.phase, amplitude }, randomSource);
    expect(rolls).toHaveBeenCalledTimes(example.expectedRolls);
    expect(state.lastSu).toBe(Math.fround(example.expectedLastSu));
    expect(drawn).toBe(state.currentUJitter);
    if (example.expectedRolls === 0) expect(drawn).toBe(0);
  });

  it("holds the rolled offset in [0, Amplitude) for a second user at the same time, and re-rolls it under a negative phase", () => {
    expect(jitter.sameTimeMultipleCalls).toMatch(/Actor B reuses the same CurrentJitter/);
    expect(jitter.sameTimeMultipleCalls).toMatch(/Actor B at the EXACT same TimeSeconds rolls appFrand\(\) again/);
    const { randomSource, rolls } = countedRandomSource();
    const states = createTexModifierStates(randomSource);
    const shared = states.jitterStateOf("Synthetic.Oscillator");
    expect(states.jitterStateOf("Synthetic.Oscillator")).toBe(shared);
    shared.lastSu = 5;
    const first = stepTexOscillatorJitterAxis(shared, { axis: "U", cycles: 500.3, phase: 0, amplitude }, randomSource);
    const second = stepTexOscillatorJitterAxis(shared, { axis: "U", cycles: 500.3, phase: 0, amplitude }, randomSource);
    expect(rolls).toHaveBeenCalledTimes(1);
    expect(second).toBe(first);
    expect(first).toBe(Math.fround(Math.fround((((rolls.mock.results[0]!.value as number) >>> 16) & 0x7fff) / 32767) * amplitude));
    expect(first).toBeGreaterThanOrEqual(0);
    expect(first).toBeLessThan(amplitude);
    const negative = { lastSu: 9.5, lastSv: 0, currentUJitter: 0, currentVJitter: 0 };
    stepTexOscillatorJitterAxis(negative, { axis: "U", cycles: 10.6, phase: -0.5, amplitude }, randomSource);
    stepTexOscillatorJitterAxis(negative, { axis: "U", cycles: 10.6, phase: -0.5, amplitude }, randomSource);
    expect(rolls).toHaveBeenCalledTimes(3);
  });

  it("keeps the shipped V axis backward check that compares Sv + 1 with LastSu", () => {
    expect(jitter.vAxisBug).toMatch(/loads LastSu \(\+0x5a8\) instead of LastSv \(\+0x5ac\)/);
    const { randomSource, rolls } = countedRandomSource();
    const state = { lastSu: 50, lastSv: 10.5, currentUJitter: 0, currentVJitter: 0 };
    expect(stepTexOscillatorJitterAxis(state, { axis: "V", cycles: 20.25, phase: 0.5, amplitude }, randomSource)).toBe(0);
    expect([state.lastSv, rolls.mock.calls.length]).toEqual([20.5, 0]);
    const readsLastSv = { lastSu: 0, lastSv: 30.5, currentUJitter: 0, currentVJitter: 0 };
    stepTexOscillatorJitterAxis(readsLastSv, { axis: "V", cycles: 20.25, phase: 0.5, amplitude }, randomSource);
    expect(readsLastSv.lastSv).toBe(30.5);
  });

  it("draws appFrand as f32 of the high 15 bits over 32767, so 0x7fff maps to exactly 1", () => {
    expect(appFrandUnit({ nextUint32: () => 0x7fff0000, nextUnit: () => 0 })).toBe(1);
    expect(appFrandUnit({ nextUint32: () => 0x0000ffff, nextUnit: () => 0 })).toBe(0);
  });
});
