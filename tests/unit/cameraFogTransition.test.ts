import { describe, expect, it } from "vitest";
import { createCameraFogTransition, type EmptyListZone } from "../../src/scene/world/cameraFogTransition";

const preset = { slot: 4, startSourceUnits: 8192, endSourceUnits: 20480 };
const haze = [188, 203, 224] as const;
const localBgra = [97, 114, 107, 255] as const;
const zoneTarget = { colourBgra: [107, 100, 84, 0] as const, startSourceUnits: 100, endSourceUnits: 15000 };
const terrainZone: EmptyListZone = { terrainZone: true, distanceFog: true, target: null, blendTime: { status: "unstaged", reason: "fog-zone-blend-time-unstaged" } };
const distanceFogZone = (blendTime: EmptyListZone["blendTime"]): EmptyListZone => ({ terrainZone: false, distanceFog: true, target: zoneTarget, blendTime });
const stagedZone = distanceFogZone({ status: "staged", seconds: 4 });
const frameSeconds = Math.fround(1 / 60);

describe("camera fog transition, one native manager (ctor 0x104447c0, render 0x1065e940)", () => {
  it("fills the preset cache at construction, so the first empty-list frame in a fog zone retargets without a restart", () => {
    const transition = createCameraFogTransition(preset, 1);
    expect(transition.advanceEmptyList(stagedZone, null, frameSeconds)).toBeNull();
    expect(transition.inspection()).toMatchObject({ route: "empty-list", lastRestart: null, previousTerrainZone: false,
      state: { targetColourBgra: [107, 100, 84, 0], targetStart: 100, targetEnd: 15000, colourBgra: [1, 1, 1, 255], start: 1.6666650772094727, end: 249.999755859375,
        remaining: 0.9833333492279053 } });
  });

  it("restarts with FogSpeed on entering the local list, keeps the timer while its target changes and keeps the local alpha 255", () => {
    const transition = createCameraFogTransition(preset, 1);
    transition.advanceLocalList(0, 10000, localBgra, frameSeconds);
    expect(transition.inspection()).toMatchObject({ route: "local-list", lastRestart: "FogSpeed", previousLocal: true,
      state: { colourBgra: [1, 1, 1, 255], start: 0, end: 166.66650390625 } });
    transition.advanceLocalList(1000, 5000, [30, 50, 200, 255], 0.25);
    expect(transition.state).toMatchObject({ oldColourBgra: [0, 0, 0, 255], remaining: Math.fround(Math.fround(1 - frameSeconds) - 0.25) });
  });

  it("copies the haze colour into old and current colour on the first terrain frame of the manager only, then restarts toward the preset with FogSpeed", () => {
    const transition = createCameraFogTransition(preset, 1);
    transition.advanceEmptyList(terrainZone, haze, 0);
    expect(transition.inspection()).toMatchObject({ terrainHazeSeen: true, lastRestart: "FogSpeed", previousTerrainZone: true,
      state: { targetColourBgra: [224, 203, 188, 255], oldColourBgra: [224, 203, 188, 255], colourBgra: [224, 203, 188, 255], targetStart: 8192, targetEnd: 20480,
        oldStart: 0, oldEnd: 0, remaining: 1 } });
    transition.advanceEmptyList(stagedZone, null, 1);
    transition.advanceEmptyList(terrainZone, [10, 20, 30], 0);
    expect(transition.state).toMatchObject({ targetColourBgra: [30, 20, 10, 0], oldColourBgra: [194, 177, 162, 255], colourBgra: [194, 177, 162, 255] });
  });

  it("restarts with the zone DistanceFogBlendTime when leaving a terrain zone and snaps with the named gap when it is unstaged", () => {
    const staged = createCameraFogTransition(preset, 1);
    staged.advanceEmptyList(terrainZone, haze, 0);
    expect(staged.advanceEmptyList(stagedZone, null, 1)).toBeNull();
    expect(staged.inspection()).toMatchObject({ lastRestart: "DistanceFogBlendTime", state: { duration: 4, remaining: 3 } });
    const unstaged = createCameraFogTransition(preset, 1);
    unstaged.advanceEmptyList(terrainZone, haze, 0);
    expect(unstaged.advanceEmptyList(distanceFogZone({ status: "unstaged", reason: "fog-zone-blend-time-unstaged" }), null, frameSeconds))
      .toBe("fog-zone-blend-time-unstaged");
    expect(unstaged.state).toMatchObject({ remaining: 0, colourBgra: [107, 100, 84, 0], start: 100, end: 15000 });
  });

  it("restarts toward the preset when the local list empties and leaves the manager untouched while the entry map mode bypasses empty-list updates", () => {
    const transition = createCameraFogTransition(preset, 1);
    transition.advanceLocalList(0, 10000, localBgra, 1);
    transition.advanceEmptyList(stagedZone, null, 0.5);
    expect(transition.inspection()).toMatchObject({ lastRestart: "FogSpeed", previousLocal: false, state: { targetStart: 8192, targetEnd: 20480, remaining: 0.5 } });
    transition.advanceLocalList(0, 10000, localBgra, 0);
    const before = structuredClone(transition.state);
    transition.bypassEmptyListUpdates();
    expect(transition.state).toEqual(before);
    expect(transition.inspection()).toMatchObject({ route: "entry-map-bypass", previousLocal: false });
  });
});
