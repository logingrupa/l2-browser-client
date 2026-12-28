import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { vi } from "vitest";
import { nativePlayerProfileUnservedFields, type NativePlayerProfile } from "../../src/assets/native/loadNativePlayerProfiles";
import { sha256, type AssetPackage, type AssetPackageManifest } from "../../src/assets/package/readAssetPackage";
import { convertedActorForwardAxis } from "../../src/assets/native/convertedActorForwardAxis";
import { assetFixture } from "../fixtures/assetPackageFixture";

interface ServedPlayerProfileFixture {
  readonly profile: Readonly<Record<string, unknown>> & { readonly forwardAxis: unknown };
}

function readServedPlayerProfileRow(profileId: string) {
  const fixturePath = resolve(`tests/fixtures/players/served-${profileId}-player-profile.json`);
  return (JSON.parse(readFileSync(fixturePath, "utf8")) as ServedPlayerProfileFixture).profile;
}

function servedPlayerProfileOfRow(profileRow: ServedPlayerProfileFixture["profile"]) {
  const { forwardAxis: _servedForwardAxis, upperItems: _servedEmptyUpperItems, ...profileFields } = profileRow;
  return { ...profileFields, unservedFields: nativePlayerProfileUnservedFields(profileFields) } as unknown as NativePlayerProfile;
}

const servedCharacterZeroFixtureRow = readServedPlayerProfileRow("character-0");
export const servedCharacterZeroProfileRow: Readonly<Record<string, unknown>> = servedCharacterZeroFixtureRow;
export const servedCharacterZeroPlayerProfile = servedPlayerProfileOfRow(servedCharacterZeroFixtureRow);
export const servedCharacterOnePlayerProfile = servedPlayerProfileOfRow(readServedPlayerProfileRow("character-1"));
export const servedCharacterEightPlayerProfile = servedPlayerProfileOfRow(readServedPlayerProfileRow("character-8"));

export const servedFighterClassMeshEvidence = { class: "LineageWarrior.MFighter", bonePath: ["HeadBone"], bone: "Bip01_head", meshPath: ["Mesh"],
  mesh: { class: "SkeletalMesh", object: "Fighter.MFighter_m000_f" } };

export function nativePawnModelWithProvenance(assetId: string, provenance: unknown): AssetPackage {
  return { manifest: { id: assetId } as AssetPackageManifest, files: new Map([["provenance.json", new TextEncoder().encode(JSON.stringify(provenance))]]) };
}

function servedPlayerModelWithParts(profile: NativePlayerProfile, parts: readonly unknown[]): AssetPackage {
  return nativePawnModelWithProvenance(profile.assetId, { schemaVersion: 1, metadata: { parts } });
}

export const servedCharacterZeroModel = servedPlayerModelWithParts(servedCharacterZeroPlayerProfile,
  [{ sourceObject: "Fighter.MFighter_m000_f", rigidAttachment: { sourceEvidence: servedFighterClassMeshEvidence } }]);
export const servedCharacterOneModel = servedPlayerModelWithParts(servedCharacterOnePlayerProfile, [{ sourceObject: "Fighter.FFighter_m000_f" }]);
export const servedCharacterEightModel = servedPlayerModelWithParts(servedCharacterEightPlayerProfile, [{ sourceObject: "Magic.MMagic_m000_f" }]);

export const fixturePlayerProfile: NativePlayerProfile = {
  id: "human-female-fighter", name: "Human female fighter", catalogId: "human-female-fighter:0",
  assetId: "fixture-model", sourceObject: "Fixture.Female", sourceSha256: "a".repeat(64),
  clips: { idle: "Wait_Native", run: "Wait_Native", attack: "Wait_Native", death: "Wait_Native" },
  actorScale: [1, 1, 1], collisionRadius: 8, collisionHeight: 23.5, sourceUnitsPerMetre: 100,
  sourceEvidence: { fixture: true }, limitations: ["Synthetic fixture, not native acceptance."], unservedFields: nativePlayerProfileUnservedFields({}),
};

export function servedPlayerProfileRows(profiles: readonly unknown[]): unknown[] {
  return profiles.map(profile => {
    const { unservedFields: _loaderNamedGaps, ...servedRow } = profile as Record<string, unknown>;
    return { forwardAxis: [...convertedActorForwardAxis], ...servedRow };
  });
}

export async function modelArchiveFixture(sourceObject: string, sourceSha256: string) {
  const fixture = await assetFixture("model", { source: { edition: "interlude", package: "Fixture", object: sourceObject, sha256: sourceSha256,
    assembly: [sourceObject] } });
  const archiveSha256 = await sha256(fixture.bytes);
  return { bytes: fixture.bytes, archive: `/l2/${archiveSha256}/asset.l2asset`, archiveSha256 };
}

export function serveStoreFiles(files: ReadonlyMap<string, Uint8Array>, protocol: "https:" | "file:" = "https:") {
  vi.stubGlobal("location", { protocol });
  const servedPrefix = protocol === "file:" ? "l2/" : "/l2/";
  const fetcher = vi.fn(async (url: string) => {
    if (!url.startsWith(servedPrefix)) throw new Error(`Unexpected request ${url}`);
    const bytes = files.get(`/l2/${url.slice(servedPrefix.length)}`);
    if (!bytes) throw new Error(`Unexpected request ${url}`);
    return new Response(bytes.slice());
  });
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}
