import { describe, expect, it } from "vitest";
import {
  bootsItemSourceGap, decoGrassSourceGap, describeSandboxWorldSourceGap, explicitSoundCaptureSourceGap, footstepAttenuationSourceGap, footstepSourceGaps,
  sandboxWorldSourceGaps, sectionFlamesSourceGap, stepSoundBanksSourceGap, stepVolumeSourceGap,
} from "../../src/runtime/sandboxWorldSourceGaps";

describe("sandbox world source gaps", () => {
  it("names the unserved footstep sources always and section flames only when the loaded section lists no flame placements", () => {
    expect(footstepSourceGaps).toEqual([stepSoundBanksSourceGap, explicitSoundCaptureSourceGap, decoGrassSourceGap, bootsItemSourceGap, stepVolumeSourceGap,
      footstepAttenuationSourceGap]);
    expect(footstepSourceGaps.map(sourceGap => sourceGap.gap)).toEqual(["stepsound-banks-not-served", "explicit-sound-capture-incomplete",
      "deco-grass-no-tile-scoped-source", "boots-item-not-wired", "step-volume-not-served", "footstep-attenuation-unverified"]);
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
