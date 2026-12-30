import type { APIRequestContext } from "@playwright/test";
import { describe, expect, it } from "vitest";
import { sandboxGreaterMusverenNpcId } from "../../src/runtime/sandboxTargetNpc";
import { fetchServedNpcProfile, fetchServedSandboxTargetProfile, servedCatalogPath } from "../browser/support/servedSandboxRecords";

const firstPackPath = "/l2/npc-profiles/first/manifest.json";
const secondPackPath = "/l2/npc-profiles/second/manifest.json";

function servedRequestOf(documents: Readonly<Record<string, unknown>>): APIRequestContext {
  const answerOf = (servedPath: string) => ({
    ok: () => servedPath in documents,
    status: () => servedPath in documents ? 200 : 404,
    json: () => Promise.resolve(documents[servedPath]),
  });
  return { get: (servedPath: string) => Promise.resolve(answerOf(servedPath)) } as unknown as APIRequestContext;
}

const servedStore = servedRequestOf({
  [servedCatalogPath]: { npcProfiles: [{ manifest: firstPackPath }, { manifest: secondPackPath }] },
  [firstPackPath]: { profiles: [{ npcId: 20001 }] },
  [secondPackPath]: { profiles: [{ npcId: sandboxGreaterMusverenNpcId, drawScale: 1.2, drawScale3D: [1, 1, 1] }] },
});

describe("served NPC profile read over HTTP", () => {
  it("finds the profile of any served npc id across every listed pack", async () => {
    expect(await fetchServedNpcProfile(servedStore, 20001)).toEqual({ npcId: 20001 });
    expect(await fetchServedSandboxTargetProfile(servedStore))
      .toEqual({ npcId: sandboxGreaterMusverenNpcId, drawScale: 1.2, drawScale3D: [1, 1, 1] });
  });

  it("refuses an npc id no served pack lists", async () => {
    await expect(fetchServedNpcProfile(servedStore, 12345)).rejects.toThrow("The served catalog lists no npc:12345 profile.");
  });

  it("refuses a catalog or pack the dev server does not answer", async () => {
    const missingPack = servedRequestOf({ [servedCatalogPath]: { npcProfiles: [{ manifest: firstPackPath }] } });
    await expect(fetchServedNpcProfile(missingPack, 20001)).rejects.toThrow(`The dev server answered 404 for ${firstPackPath}.`);
  });
});
