import { describe, expect, it } from "vitest";
import {
  bootsItemSourceGap, decoGrassSourceGap, describeSandboxWorldSourceGap, footstepCameraListenerSourceGap, footstepSourceGaps, moveTypeSetupWritersSourceGap,
  pawnAttachmentBoneSourceGap, sandboxWorldSourceGaps, sectionFlamesSourceGap, stepSoundBanksSourceGap, stepVolumeSourceGap,
} from "../../src/runtime/sandboxWorldSourceGaps";
import { liveCaptureCitation, liveCaptureManifestPrefix, liveCaptures } from "../fixtures/liveCaptures20261227Fixture";

describe("sandbox world source gaps", () => {
  it("names the unserved footstep sources always and section flames only when the loaded section lists no flame placements", () => {
    expect(footstepSourceGaps).toEqual([stepSoundBanksSourceGap, pawnAttachmentBoneSourceGap, moveTypeSetupWritersSourceGap, decoGrassSourceGap, bootsItemSourceGap,
      stepVolumeSourceGap, footstepCameraListenerSourceGap]);
    expect(footstepSourceGaps.map(sourceGap => sourceGap.gap)).toEqual(["stepsound-banks-not-served", "pawn-attachment-bone-unresolved",
      "move-type-setup-writers-unverified", "deco-grass-no-tile-scoped-source", "boots-item-not-wired", "step-volume-not-served", "footstep-camera-listener-not-modelled"]);
    expect(sandboxWorldSourceGaps(true, null)).toEqual([...footstepSourceGaps, sectionFlamesSourceGap]);
    expect(sandboxWorldSourceGaps(false, null)).toEqual(footstepSourceGaps);
    expect(sandboxWorldSourceGaps(false, "static-mesh-materials-resource-absent")).toEqual([
      ...footstepSourceGaps,
      { gap: "tile-flames-plan-gap", reason: "static-mesh-materials-resource-absent" },
    ]);
  });

  it("keeps the camera listener a runtime gap and states the facts the live camera capture confirms", () => {
    const { playSoundGain } = liveCaptures;
    for (const pin of [liveCaptureCitation(playSoundGain), liveCaptureManifestPrefix, liveCaptures.limit, `0 at ${playSoundGain.silentAtUnits} UU from the camera`,
      "every later update writes the same formula with the camera distance", "the OpenAL listener sits at the camera"]) {
      expect(footstepCameraListenerSourceGap.reason).toContain(pin);
    }
    expect(footstepCameraListenerSourceGap.reason).not.toContain("outstanding");
  });

  it("describes a gap as its name followed by its reason", () => {
    expect(describeSandboxWorldSourceGap(decoGrassSourceGap)).toBe(`deco-grass-no-tile-scoped-source: ${decoGrassSourceGap.reason}`);
  });
});
