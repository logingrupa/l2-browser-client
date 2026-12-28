import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { characterBodyMeshSlotUnservedReasonPrefix, characterDefaultBodyPartRule, readCharacterDefaultBodyParts }
  from "../../src/assets/native/nativeCharacterDefaultBodyParts";
import type { AssetPackage, AssetPackageManifest } from "../../src/assets/package/readAssetPackage";

interface ServedCharacterBodyMeshParts {
  readonly archive: string;
  readonly assetId: string;
  readonly sourceObject: string;
  readonly assembly: readonly string[];
  readonly parts: readonly Record<string, unknown>[];
}

const servedFixturePath = "tests/fixtures/players/served-character-body-mesh-parts.json";
const servedCharacters = (JSON.parse(readFileSync(resolve(servedFixturePath), "utf8")) as {
  readonly characters: Readonly<Record<string, ServedCharacterBodyMeshParts>>;
}).characters;

function characterPackage(served: ServedCharacterBodyMeshParts, parts: unknown, assembly: unknown = served.assembly): AssetPackage {
  const manifest = { id: served.assetId, source: { object: served.sourceObject, assembly } } as unknown as AssetPackageManifest;
  return { manifest, files: new Map([["provenance.json", new TextEncoder().encode(JSON.stringify({ metadata: { parts } }))]]) };
}

function servedCharacter(catalogId: string): ServedCharacterBodyMeshParts {
  const served = servedCharacters[catalogId];
  if (served === undefined) throw new Error(`${servedFixturePath} has no ${catalogId}`);
  return served;
}

const characterZero = servedCharacter("character-model:0"), characterOne = servedCharacter("character-model:1");

describe(`character default body parts from ${servedFixturePath}`, () => {
  it(`maps render slots 0 to 3 to body_mesh4, 2, 1 and 3 of the served ${characterZero.archive} and ${characterOne.archive}`, () => {
    expect(readCharacterDefaultBodyParts(characterPackage(characterZero, characterZero.parts))).toEqual([
      { status: "served", slot: 0, bodyMeshField: "body_mesh4", sourceObject: "Fighter.MFighter_m001_b" },
      { status: "served", slot: 1, bodyMeshField: "body_mesh2", sourceObject: "Fighter.MFighter_m001_l" },
      { status: "served", slot: 2, bodyMeshField: "body_mesh1", sourceObject: "Fighter.MFighter_m001_u" },
      { status: "served", slot: 3, bodyMeshField: "body_mesh3", sourceObject: "Fighter.MFighter_m001_g" },
    ]);
    expect(readCharacterDefaultBodyParts(characterPackage(characterOne, characterOne.parts)).map(part => part.status === "served" && part.sourceObject))
      .toEqual(["Fighter.FFighter_m001_b", "Fighter.FFighter_m001_l", "Fighter.FFighter_m001_u", "Fighter.FFighter_m001_g"]);
    expect(characterDefaultBodyPartRule).toContain("slot 2 is body_mesh1, 1 body_mesh2, 3 body_mesh3 and 0 body_mesh4");
  });

  it("names a body mesh slot the provenance does not serve and keeps the other slots", () => {
    const withoutBoots = characterZero.parts.filter(part => part.sourceObject !== "Fighter.MFighter_m001_b");
    expect(readCharacterDefaultBodyParts(characterPackage(characterZero, withoutBoots))[0])
      .toEqual({ status: "gap", slot: 0, bodyMeshField: "body_mesh4", reason: `${characterBodyMeshSlotUnservedReasonPrefix}body_mesh4` });
    expect(readCharacterDefaultBodyParts(characterPackage(characterZero, withoutBoots)).filter(part => part.status === "served")).toHaveLength(3);
    const withoutProvenance: AssetPackage = { manifest: characterPackage(characterZero, []).manifest, files: new Map() };
    expect(readCharacterDefaultBodyParts(withoutProvenance).map(part => part.status === "gap" && part.reason)).toEqual([
      "character-body-mesh-slot-unserved:body_mesh4", "character-body-mesh-slot-unserved:body_mesh2",
      "character-body-mesh-slot-unserved:body_mesh1", "character-body-mesh-slot-unserved:body_mesh3"]);
  });

  it("refuses malformed body mesh provenance", () => {
    const [chest, legs] = characterZero.parts as [Record<string, unknown>, Record<string, unknown>];
    const chestBinding = chest.sourceBinding as Record<string, unknown>;
    const refused = (parts: unknown, assembly?: unknown) => () => readCharacterDefaultBodyParts(characterPackage(characterZero, parts, assembly));
    expect(refused({})).toThrow("provenance metadata.parts is not a list");
    expect(refused(["Fighter.MFighter_m001_u"])).toThrow("provenance part 0 is not an object");
    expect(refused([{ ...chest, sourceBinding: { meshReference: "Fighter.MFighter_m001_u" } }])).toThrow("has a sourceBinding without a meshPath list");
    expect(refused([{ ...chest, sourceBinding: { ...chestBinding, meshPath: ["Char", 0, "body_mesh", "body_mesh5"] } }]))
      .toThrow("which is no [collection, row, body_mesh, body_mesh1 to body_mesh4]");
    expect(refused([{ ...chest, sourceObject: "Fighter.MFighter_m009_u" }])).toThrow("which is no member of the source assembly");
    expect(refused([{ ...chest, sourceBinding: { ...chestBinding, meshReference: "Fighter.MFighter_m001_l" } }])).toThrow("cites the meshReference");
    expect(refused([chest, chest])).toThrow("serves body_mesh1 a second time");
    const legsBinding = legs.sourceBinding as Record<string, unknown>;
    expect(refused([chest, { ...legs, sourceBinding: { ...legsBinding, meshPath: ["Char", 1, "body_mesh", "body_mesh2"] } }]))
      .toThrow("cites chargrp row 1, but body_mesh1 cites row 0");
    expect(refused(characterZero.parts, "Fighter.MFighter_m001_u")).toThrow("declares no source assembly of part objects");
  });
});
