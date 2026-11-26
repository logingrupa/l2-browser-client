import { describe, expect, it } from "vitest";
import { decodeTileLightingRecords, type TileLightingZone } from "../../src/scene/world/lighting/tileLightingRecords";
import {
  SUN_LENS_FLARE_SLOT_COUNT, parseSharedSkySunLensFlare, parseSunLensFlareSlots, tileSkyZoneSunLensFlareSlots, type SunLensFlareSlotReading,
} from "../../src/scene/world/sunLensFlareSlots";
import { celestialSkySnapshot } from "../support/celestialSnapshotFixture";
import { db33LensFlareTextures, db33SkyZoneLensFlareSlots, lensFlareSlotRecords } from "../support/sunLensFlareSlotFixture";
import { tileLightingFixtureSkyZoneIndex, tileLightingRecordsDocument } from "../support/tileLightingFixture";

const resolvedSlots: SunLensFlareSlotReading = { status: "resolved", slots: db33SkyZoneLensFlareSlots };

function zone(zoneIndex: number, sunLensFlareSlots: SunLensFlareSlotReading | null): TileLightingZone {
  return { zoneIndex, fog: null, distanceFogAlpha: null, unresolvedReason: null, distanceFogBlendTime: { status: "staged", seconds: 0 },
    clearToFogColour: { status: "keeps-clear" }, sunLensFlareSlots };
}

describe("sun lens flare slots (sky.json v5 and lighting 23 zone records)", () => {
  it("reads the DB-33 skylevel.SkyZoneInfo0 slots 0 to 11 with the null texture slots kept", () => {
    expect(SUN_LENS_FLARE_SLOT_COUNT.value).toBe(12);
    const flare = parseSharedSkySunLensFlare(celestialSkySnapshot([]));
    expect(flare.slots).toEqual(resolvedSlots);
    expect([...flare.stagedTextures].sort()).toEqual(db33LensFlareTextures.map(texture => texture.toLowerCase()).sort());
  });

  it("names every unresolved slot field instead of reading a value", () => {
    expect(parseSunLensFlareSlots(lensFlareSlotRecords(db33SkyZoneLensFlareSlots, new Set([10])), "zones[2]")).toEqual({ status: "unresolved",
      reasons: ["sun-lens-flare-slot-field-unresolved:10:LensFlare", "sun-lens-flare-slot-field-unresolved:10:LensFlareOffset",
        "sun-lens-flare-slot-field-unresolved:10:LensFlareScale"] });
  });

  it("refuses a slot list of the wrong length, out of order or whose texture differs from its LensFlare reference", () => {
    const slots = lensFlareSlotRecords(db33SkyZoneLensFlareSlots);
    expect(() => parseSunLensFlareSlots(slots.slice(1), "zones[2]")).toThrow("must list 12 slots");
    expect(() => parseSunLensFlareSlots([slots[1], slots[0], ...slots.slice(2)], "zones[2]")).toThrow("slot 0 must hold");
    expect(() => parseSunLensFlareSlots([{ ...slots[0]!, texture: "L2_Skies.FlareSet.Flare01" }, ...slots.slice(1)], "zones[2]")).toThrow("does not match");
  });

  it("reads the root pass slots from the one slotted zone of the viewport tile and names every other case", () => {
    const staged = new Set(db33LensFlareTextures.map(texture => texture.toLowerCase()));
    expect(tileSkyZoneSunLensFlareSlots([zone(0, null), zone(1, resolvedSlots)], staged)).toBe(resolvedSlots);
    for (const zones of [[zone(0, null)], [zone(1, resolvedSlots), zone(2, resolvedSlots)]]) {
      expect(tileSkyZoneSunLensFlareSlots(zones, staged)).toEqual({ status: "unresolved", reasons: ["sun-lens-flare-tile-sky-zone-unresolved"] });
    }
    const foreign: SunLensFlareSlotReading = { status: "resolved", slots: [{ slot: 0, texture: "Tile.Flare99", offset: 0, scale: 1 }] };
    expect(tileSkyZoneSunLensFlareSlots([zone(1, foreign)], staged)).toEqual({ status: "unresolved", reasons: ["sun-lens-flare-tile-texture-unstaged:Tile.Flare99"] });
  });

  it("reads the lighting 23 zone slots and names a sky zone record staged before lighting 23 as unstaged", () => {
    const document = tileLightingRecordsDocument();
    expect(decodeTileLightingRecords(document).zones.map(zone => zone.sunLensFlareSlots?.status ?? null)).toEqual([null, null, null, "resolved"]);
    const beforeLighting23 = { ...document, zones: document.zones.map(({ sunLensFlareSlots: _slots, ...zone }) => ({ ...zone,
      sky: zone.zoneIndex === tileLightingFixtureSkyZoneIndex })) };
    expect(decodeTileLightingRecords(beforeLighting23).zones.map(zone => zone.sunLensFlareSlots)).toEqual([null, null, null,
      { status: "unresolved", reasons: ["sun-lens-flare-tile-slots-unstaged"] }]);
  });
});
