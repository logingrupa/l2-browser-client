import { describe, expect, it } from "vitest";
import {
  decoGrassSourceGap, describeSandboxWorldSourceGap, footstepNotifiesSourceGap, sandboxWorldSourceGaps, sectionFlamesSourceGap, stepSoundsSourceGap,
} from "../../src/runtime/sandboxWorldSourceGaps";

describe("sandbox world source gaps", () => {
  it("names footsteps, stepsounds and deco grass always and section flames only while no flame presentation exists", () => {
    expect(sandboxWorldSourceGaps(false)).toEqual([footstepNotifiesSourceGap, stepSoundsSourceGap, decoGrassSourceGap, sectionFlamesSourceGap]);
    expect(sandboxWorldSourceGaps(true)).toEqual([footstepNotifiesSourceGap, stepSoundsSourceGap, decoGrassSourceGap]);
  });

  it("describes a gap as its name followed by its reason", () => {
    expect(describeSandboxWorldSourceGap(decoGrassSourceGap)).toBe(`deco-grass-no-tile-scoped-source: ${decoGrassSourceGap.reason}`);
  });
});
