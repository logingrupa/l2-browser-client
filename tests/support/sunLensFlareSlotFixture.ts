import type { SunLensFlareSlot } from "../../src/environment/model/sunLensFlareElements";
import { readSunLensFlareDb33Fixtures } from "./sunLensFlareDb33Fixtures";

export const db33SkyZoneLensFlareSlots: readonly SunLensFlareSlot[] = readSunLensFlareDb33Fixtures().skyZoneSlots;

export const db33LensFlareTextures = [...new Set(db33SkyZoneLensFlareSlots.flatMap(({ texture }) => (texture === null ? [] : [texture])))];

const slotCount = 12;

function fieldRecord(field: string, value: unknown, provenance: string) {
  return { field, value, provenance, declaringClass: provenance === "unresolved" ? null : "Engine.ZoneInfo", source: null };
}

export function lensFlareSlotRecords(populated: readonly SunLensFlareSlot[], unresolvedSlots: ReadonlySet<number> = new Set()) {
  return Array.from({ length: slotCount }, (_, slot) => {
    const entry = populated.find(candidate => candidate.slot === slot && candidate.texture !== null);
    if (unresolvedSlots.has(slot)) {
      return { slot, texture: null, fields: { LensFlare: fieldRecord("LensFlare", null, "unresolved"), LensFlareOffset: fieldRecord("LensFlareOffset", null, "unresolved"),
        LensFlareScale: fieldRecord("LensFlareScale", null, "unresolved") } };
    }
    if (entry === undefined) {
      return { slot, texture: null, fields: { LensFlare: fieldRecord("LensFlare", null, "ue-zero"), LensFlareOffset: fieldRecord("LensFlareOffset", 0, "ue-zero"),
        LensFlareScale: fieldRecord("LensFlareScale", 0, "ue-zero") } };
    }
    return { slot, texture: entry.texture, fields: { LensFlare: fieldRecord("LensFlare", { class: "Texture", object: entry.texture! }, "authored"),
      LensFlareOffset: fieldRecord("LensFlareOffset", entry.offset, "authored"), LensFlareScale: fieldRecord("LensFlareScale", entry.scale, "authored") } };
  });
}
