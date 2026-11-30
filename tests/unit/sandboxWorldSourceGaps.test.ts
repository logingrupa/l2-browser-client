import { describe, expect, it } from "vitest";
import {
  decoGrassSourceGap, describeSandboxWorldSourceGap, footstepNotifiesSourceGap, footstepSourceGaps, sandboxWorldSourceGaps, sectionFlamesSourceGap, stepSoundsSourceGap,
} from "../../src/runtime/sandboxWorldSourceGaps";

describe("sandbox world source gaps", () => {
  it("names footsteps, stepsounds and deco grass always and section flames only when the loaded section lists no flame placements", () => {
    expect(footstepSourceGaps).toEqual([footstepNotifiesSourceGap, stepSoundsSourceGap, decoGrassSourceGap]);
    expect(sandboxWorldSourceGaps(true, null)).toEqual([...footstepSourceGaps, sectionFlamesSourceGap]);
    expect(sandboxWorldSourceGaps(false, null)).toEqual(footstepSourceGaps);
    expect(sandboxWorldSourceGaps(false, "static-mesh-materials-resource-absent")).toEqual([
      ...footstepSourceGaps,
      { gap: "tile-flames-plan-gap", reason: "static-mesh-materials-resource-absent" },
    ]);
  });

  it("describes a gap as its name followed by its reason", () => {
    expect(describeSandboxWorldSourceGap(decoGrassSourceGap)).toBe(`deco-grass-no-tile-scoped-source: ${decoGrassSourceGap.reason}`);
  });
});
