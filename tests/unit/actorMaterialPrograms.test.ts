import { afterEach, describe, expect, it, vi } from "vitest";
import {
  actorMaterialProgramsOfCatalog, actorSlotMaterialExportDiffersReasonPrefix, actorSlotMaterialNoneReason, actorSlotMaterialUnlistedReason,
  parseActorMaterialProgramListing,
  readActorModelSlotSourceObjects,
} from "../../src/assets/native/actorMaterialPrograms";
import { sha256, type AssetPackage } from "../../src/assets/package/readAssetPackage";

const programSha256 = "ab".repeat(32);
const portedObject = "LineageNpcsTex.e_teleporter_FHuman.e_teleporter_FHuman_m00_t00_b00";
const unportedObject = "LineageNpcsTex.Synthetic.UnportedGlow";
const tallumShaderPath = "LineageWeaponsTex.tallum_blade.tallum_blade_t00_wp";
const signal = () => new AbortController().signal;

function listing(fields: Record<string, unknown> = {}) {
  return { kind: "native-actor-material-program", schemaVersion: 1, sourceObject: portedObject, exportIndex: null,
    program: { directory: `native-materials/${programSha256}`, programSha256 }, rootPorted: true, gapReasons: [],
    files: { [`${programSha256}/program.json`]: { sha256: programSha256, bytes: 10 } }, ...fields };
}

async function servedListings(listings: readonly Record<string, unknown>[]) {
  const served = new Map<string, Uint8Array<ArrayBuffer>>(), records = [];
  for (const value of listings) {
    const bytes = new TextEncoder().encode(JSON.stringify(value)), listingSha256 = await sha256(bytes);
    const manifest = `/l2/native-materials/material-program-${listingSha256}.json`;
    served.set(manifest, bytes);
    records.push({ id: `material-program:${String(value.sourceObject)}`, manifest, manifestSha256: listingSha256, manifestBytes: bytes.length });
  }
  const fetchResource = vi.fn(async (url: string) => {
    const bytes = served.get(url);
    return bytes ? new Response(bytes.slice()) : new Response("missing", { status: 404 });
  });
  vi.stubGlobal("fetch", fetchResource);
  return { records, served, fetchResource };
}

function assetWithProvenance(provenance: unknown): AssetPackage {
  const files = new Map<string, Uint8Array>();
  if (provenance !== undefined) files.set("provenance.json", new TextEncoder().encode(JSON.stringify(provenance)));
  return { manifest: { id: "interlude:Synthetic.Actor" } as AssetPackage["manifest"], files };
}

afterEach(() => { vi.unstubAllGlobals(); });

describe("the actor material program listing", () => {
  it("parses a ported program and an unported root with its reasons", () => {
    expect(parseActorMaterialProgramListing(listing(), portedObject))
      .toEqual({ sourceObject: portedObject, exportIndex: null, programMaterialId: programSha256, rootPorted: true, gapReasons: [] });
    expect(parseActorMaterialProgramListing(listing({ sourceObject: tallumShaderPath, exportIndex: 822 }), tallumShaderPath)).toMatchObject({ exportIndex: 822 });
    const sealedBeforeExportIndex = Object.fromEntries(Object.entries(listing()).filter(([field]) => field !== "exportIndex"));
    expect(parseActorMaterialProgramListing(sealedBeforeExportIndex, portedObject)).toMatchObject({ exportIndex: null });
    expect(() => parseActorMaterialProgramListing({ ...sealedBeforeExportIndex, extra: 1 }, portedObject)).toThrow("holding exactly");
    expect(parseActorMaterialProgramListing(listing({ sourceObject: unportedObject, rootPorted: false, gapReasons: ["material-class-unported:Engine.GlowModifier"] }), unportedObject))
      .toMatchObject({ rootPorted: false, gapReasons: ["material-class-unported:Engine.GlowModifier"] });
  });

  it.each([
    ["another source object", listing(), unportedObject, "names source object"],
    ["an unported root without a gap reason", listing({ rootPorted: false }), portedObject, "unported root without a gap reason"],
    ["a ported root without a program", listing({ program: null }), portedObject, "ported root without a program"],
    ["a program pin naming another directory", listing({ program: { directory: "native-materials/other", programSha256 } }), portedObject, "no native-materials program pin"],
    ["an extra field", listing({ extra: true }), portedObject, "holding exactly"],
    ["an export index that is no export", listing({ exportIndex: 0 }), portedObject, "exportIndex must be null or an export index"],
  ])("refuses %s", (_description, value, expected, message) => {
    expect(() => parseActorMaterialProgramListing(value, expected)).toThrow(message);
  });
});

describe("the slot to program join of the materialPrograms catalog slice", () => {
  it("joins an object whose UE2 name holds an apostrophe", async () => {
    const apostrophe = "LineageWeaponsTex.knife_o'_silenus.knife_o'_silenus_t00_wp";
    const { records } = await servedListings([listing({ sourceObject: apostrophe })]);
    expect(await actorMaterialProgramsOfCatalog({ materialPrograms: records }).joinSlot(apostrophe, null, signal()))
      .toEqual({ kind: "program", sourceObject: apostrophe, programMaterialId: programSha256 });
  });

  it("joins a slot object to its ported program without regard to case and fetches each listing once", async () => {
    const { records, fetchResource } = await servedListings([listing()]);
    const programs = actorMaterialProgramsOfCatalog({ materialPrograms: records });
    const expected = { kind: "program", sourceObject: portedObject, programMaterialId: programSha256 };
    expect(await programs.joinSlot(portedObject.toUpperCase(), null, signal())).toEqual(expected);
    expect(await programs.joinSlot(portedObject, null, signal())).toEqual(expected);
    expect(fetchResource).toHaveBeenCalledTimes(1);
  });

  it("names the gap reasons of an unported root, an unlisted object, a slot without an object and a listing that differs from its pin", async () => {
    const unported = listing({ sourceObject: unportedObject, rootPorted: false, gapReasons: ["material-class-unported:Engine.GlowModifier"] });
    const { records, served } = await servedListings([listing(), unported]);
    served.set(records[0]!.manifest, new TextEncoder().encode("{}"));
    const programs = actorMaterialProgramsOfCatalog({ materialPrograms: records });
    expect(await programs.joinSlot(unportedObject, null, signal())).toEqual({ kind: "gap", sourceObject: unportedObject, reasons: ["material-class-unported:Engine.GlowModifier"] });
    expect(await programs.joinSlot("Other.Material", null, signal())).toEqual({ kind: "gap", sourceObject: "Other.Material", reasons: [actorSlotMaterialUnlistedReason] });
    expect(await programs.joinSlot(null, null, signal())).toEqual({ kind: "gap", sourceObject: null, reasons: [actorSlotMaterialNoneReason] });
    const tampered = await programs.joinSlot(portedObject, null, signal());
    expect(tampered).toMatchObject({ kind: "gap", sourceObject: portedObject });
    expect(tampered.kind === "gap" && tampered.reasons[0]).toMatch(/^actor-material-program-invalid:Native resource hash\/length mismatch/);
  });

  it("joins a slot by its path and refuses a slot whose export index differs from the listing export index", async () => {
    const { records, fetchResource } = await servedListings([listing({ sourceObject: tallumShaderPath, exportIndex: 822 }), listing()]);
    const programs = actorMaterialProgramsOfCatalog({ materialPrograms: records });
    expect(await programs.joinSlot(tallumShaderPath, 822, signal())).toEqual({ kind: "program", sourceObject: tallumShaderPath, programMaterialId: programSha256 });
    expect(await programs.joinSlot(tallumShaderPath, 963, signal()))
      .toEqual({ kind: "gap", sourceObject: tallumShaderPath, reasons: [`${actorSlotMaterialExportDiffersReasonPrefix}listing 822 slot 963`] });
    expect(await programs.joinSlot(tallumShaderPath, null, signal()))
      .toEqual({ kind: "gap", sourceObject: tallumShaderPath, reasons: [`${actorSlotMaterialExportDiffersReasonPrefix}listing 822 slot null`] });
    expect(await programs.joinSlot(portedObject, 5, signal()))
      .toEqual({ kind: "gap", sourceObject: portedObject, reasons: [`${actorSlotMaterialExportDiffersReasonPrefix}listing null slot 5`] });
    expect(fetchResource).toHaveBeenCalledTimes(2);
  });

  it("refuses a catalog record that is no pinned listing and an object listed twice", async () => {
    const { records } = await servedListings([listing()]);
    for (const id of ["material-program:NoGroup", `material-program:${portedObject}#822`]) {
      expect(() => actorMaterialProgramsOfCatalog({ materialPrograms: [{ ...records[0]!, id }] })).toThrow("materialPrograms entry is invalid");
    }
    expect(() => actorMaterialProgramsOfCatalog({ materialPrograms: [records[0]!, { ...records[0]!, id: records[0]!.id.toUpperCase().replace("MATERIAL-PROGRAM:", "material-program:") }] }))
      .toThrow("lists LINEAGENPCSTEX");
  });
});

describe("the slot source objects of an actor model package", () => {
  it("reads the object the converter resolved for each slot root, of a model and of an assembly in glTF material order", () => {
    expect(readActorModelSlotSourceObjects(assetWithProvenance({ metadata: { materialSlots: [
      { sourceReference: "Pack.Short", nativeMaterialGraph: [{ object: portedObject }], texture: "Pack.Group.Leaf" },
      { sourceReference: "Pack.Texture", texture: "Pack.Group.TextureRoot" },
      { sourceReference: "Pack.Combiner", unsupportedMaterialAdapter: { class: "Combiner", object: "pack.group.combinerroot" } },
      { binding: "unbound-source-slot" }] } })))
      .toEqual({ kind: "slots", sourceObjects: [portedObject, "Pack.Group.TextureRoot", "pack.group.combinerroot", null], exportIndexes: [null, null, null, null] });
    expect(readActorModelSlotSourceObjects(assetWithProvenance({ metadata: { parts: [{ materialSlots: [{ texture: "A.B" }] }, { materialSlots: [{ texture: "C.D" }] }] } })))
      .toEqual({ kind: "slots", sourceObjects: ["A.B", "C.D"], exportIndexes: [null, null] });
    expect(readActorModelSlotSourceObjects(assetWithProvenance({ metadata: { materialSlots: [{ texture: "LineageWeaponsTex.knife_o'_silenus.knife_o'_silenus_t00_wp" }] } })))
      .toEqual({ kind: "slots", sourceObjects: ["LineageWeaponsTex.knife_o'_silenus.knife_o'_silenus_t00_wp"], exportIndexes: [null] });
  });

  it("reads a null-material section the converter bound to Engine.DefaultTexture as that one object, so it joins its shared program (RW-21 q4)", () => {
    expect(readActorModelSlotSourceObjects(assetWithProvenance({ metadata: { materialSlots: [
      { binding: "native-null-material-default-texture", sourceMaterial: "None", nativeMaterialGraph: [], texture: "Engine.DefaultTexture", textureExportIndex: 2756 }] } })))
      .toEqual({ kind: "slots", sourceObjects: ["Engine.DefaultTexture"], exportIndexes: [2756] });
  });

  it("names the export index the converter chose for a slot root", () => {
    expect(readActorModelSlotSourceObjects(assetWithProvenance({ metadata: { materialSlots: [
      { nativeMaterialGraph: [{ object: tallumShaderPath, exportIndex: 822, class: "Shader" }], texture: "LineageWeaponsTex.tallum_blade.tallum_blade_t00_sp", textureExportIndex: 52 },
      { nativeMaterialGraph: [], texture: "LineageWeaponsTex.dragon_flame_head.dragon_flame_head_t00_wp", textureExportIndex: 71 },
      { unsupportedMaterialAdapter: { class: "GlowModifier", object: "LineageWeaponsTex.doom_hammer.doom_hammer_t01_wp", exportIndex: 1116 } }] } })))
      .toEqual({ kind: "slots", sourceObjects: [tallumShaderPath, "LineageWeaponsTex.dragon_flame_head.dragon_flame_head_t00_wp",
        "LineageWeaponsTex.doom_hammer.doom_hammer_t01_wp"], exportIndexes: [822, 71, 1116] });
    for (const exportIndex of [0, 1.5, "822"]) {
      expect(() => readActorModelSlotSourceObjects(assetWithProvenance({ metadata: { materialSlots: [{ texture: "A.B", textureExportIndex: exportIndex }] } })))
        .toThrow("which is no export index");
    }
  });

  it("states an absent slot list and refuses a slot reference that is no object name", () => {
    expect(readActorModelSlotSourceObjects(assetWithProvenance(undefined))).toEqual({ kind: "absent" });
    expect(readActorModelSlotSourceObjects(assetWithProvenance({ metadata: {} }))).toEqual({ kind: "absent" });
    expect(() => readActorModelSlotSourceObjects(assetWithProvenance({ metadata: { materialSlots: [{ texture: "not an object" }] } }))).toThrow("no qualified object name");
  });

  it("refuses a provenance file that is not UTF-8 JSON with the model named", () => {
    const asset: AssetPackage = { manifest: { id: "interlude:actor:fixture" } as AssetPackage["manifest"], files: new Map([["provenance.json", new TextEncoder().encode("{")]]) };
    expect(() => readActorModelSlotSourceObjects(asset)).toThrow("Native actor model interlude:actor:fixture provenance.json is not UTF-8 JSON.");
  });
});
