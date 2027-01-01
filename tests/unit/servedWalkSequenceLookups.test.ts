import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { decodeUtf8Json } from "../../src/assets/native/decodeUtf8Json";
import { animationFamiliesFile, readNativeAnimationFamilyClips } from "../../src/assets/native/nativeAnimationFamilyClips";
import { findPawnWalkSequence } from "../../src/assets/native/pawnLocomotionAnimationSelection";
import { readServedModelArchive } from "../support/servedModelArchive";
import { pinnedWalkNameBodies } from "./support/waitMovementRw13Fixture";

const walkNameCitation = "rea-deliveries/20261231-wait-movement-rw13 (manifest af1319ef) RW13-5 walk-names.json aed2b266";
const walkNameBodies = pinnedWalkNameBodies();
const servedCharacterModelIds = walkNameBodies.map((_, characterIndex) => `character-model:${characterIndex}`);
const servedArchiveReadTimeoutMilliseconds = 60_000;
const checkedBodies = new Set<string>();

function servedFamiliesSection(familiesBytes: Uint8Array | undefined, catalogId: string): string {
  if (familiesBytes === undefined) throw new Error(`${catalogId} serves no ${animationFamiliesFile}`);
  return (decodeUtf8Json(familiesBytes, () => new Error(`${catalogId} ${animationFamiliesFile} is not UTF-8 JSON`)) as { readonly section: string }).section;
}

describe.skipIf(!existsSync("public/l2/catalog.json"))(`served WalkAnimName[w] lookups against the client's loaded walk names (${walkNameCitation})`, () => {
  it.each(servedCharacterModelIds)("RW13-5 %s finds WalkAnimName[w] exactly where the client finds it, so its not-found converter statuses mean FindSeq null", async catalogId => {
    const archive = await readServedModelArchive(catalogId);
    const section = servedFamiliesSection(archive.files.get(animationFamiliesFile), catalogId);
    const body = walkNameBodies.find(candidate => candidate.body === section);
    if (body === undefined) throw new Error(`${catalogId} section ${section} is not one of the 14 bodies`);
    const families = readNativeAnimationFamilyClips(archive);
    const lookupKinds = body.found.map((_, weaponType) => findPawnWalkSequence({ status: "resolved", weaponType }, families).kind);
    expect(lookupKinds).toEqual(body.found.map(found => found ? "found" : "not-found"));
    checkedBodies.add(section);
  }, servedArchiveReadTimeoutMilliseconds);

  it("RW13-5 checks each of the 14 bodies once", () => {
    expect([...checkedBodies].sort()).toEqual(walkNameBodies.map(body => body.body).sort());
  });
});
