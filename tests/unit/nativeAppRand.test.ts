import { describe, expect, it } from "vitest";
import fixtureText from "../fixtures/audio/footstep-notify-fs1.json?raw";
import { nativeAppRandSource, sessionSeededNativeAppRand } from "../../src/audio/nativeAppRand";
import { resolveFootstepNotify, type FootstepNotifyContext, type FootstepNotifyRow } from "../../src/audio/nativeFootstepNotifyRule";
import { createRandomStream, deriveStreamSeed } from "../../src/shared/random";

const servedNotifyRow: FootstepNotifyRow = { ...(JSON.parse(fixtureText) as { notify: Omit<FootstepNotifyRow, "sound"> }).notify, sound: null };
const remoteTerrainStep: FootstepNotifyContext = {
  moveByte: 0, boots: null, base: { kind: "terrain", actor: "TerrainInfo0" }, footVolume: null, bodyVolume: null, decoGrassCount: null, isLocalPawn: false,
  stepSoundNames: () => null,
};

describe("native appRand stream", () => {
  it("repeats for the same session seed and draws the native-app-rand domain", () => {
    const first = sessionSeededNativeAppRand(7), second = sessionSeededNativeAppRand(7);
    const domainStream = createRandomStream(deriveStreamSeed(7, "native-app-rand", []));
    const firstDraws = [first(), first(), first()];
    expect([second(), second(), second()]).toEqual(firstDraws);
    expect([domainStream.nextUint32(), domainStream.nextUint32(), domainStream.nextUint32()]).toEqual(firstDraws);
  });

  it("is one stream for footsteps and combat: a footstep notify's gate and bank draws shift the next combat draw by two", () => {
    const shared = sessionSeededNativeAppRand(20261204), reference = sessionSeededNativeAppRand(20261204);
    const result = resolveFootstepNotify(servedNotifyRow, remoteTerrainStep, shared);
    expect(result.branch).toBe("terrain-default");
    const referenceDraws = [reference(), reference(), reference()];
    expect(shared()).toBe(referenceDraws[2]);
  });

  it("cites the footstep and combat verification notes for the one Core.dll import", () => {
    for (const evidence of ["?appRand@@YAHXZ", "0x11d8dad4", "20261130-footstep-fs1-verify/report.md", "20261130-footstep-fs2-verify/verified-fs2.md",
      "20261130-combat-audio-ca1-verify/verified-ca1.md", "state * 214013 + 2531011", "seeded by rdtsc", "q6.json ee72280a"]) expect(nativeAppRandSource).toContain(evidence);
  });
});
