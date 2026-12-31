import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { Quaternion } from "@babylonjs/core/Maths/math.vector";
import { blendNativeRotationToRef, nativeOrderRotationDot, nativeWrapRotationTarget } from "../../src/assets/package/nativeRotationBlend";
import { parseNativeRotationBlendConstants } from "../../src/assets/package/nativeRotationBlendConstants";
import { pinnedRw17AddendumText, rw17AddendumSource } from "./support/rw17AddendumFixture";
import { rw14CaseTracks, withCaseTrack } from "./support/rw14CaseTrackPlayback";

interface BlendSampleRow {
  readonly time: number; readonly key: number; readonly next: number; readonly alpha: number;
  readonly dotStoredOnceBits: string; readonly result: "held" | "linear" | "key"; readonly quatBits: readonly string[];
}

const blendSamples = JSON.parse(pinnedRw17AddendumText("blend-samples.json")) as { object: string; sequence: string; track: number; rows: BlendSampleRow[] };
const solinaWaitTrack = rw14CaseTracks.tracks.find(track => track.key === `${blendSamples.object} / ${blendSamples.sequence} / ${blendSamples.track}`)!;
const committedRecipe = JSON.parse(readFileSync(new URL("../../recipes/animation/native-rotation-blend-constants.json", import.meta.url), "utf8")) as { constants: Record<string, unknown>[] };

function float32Bits(value: number): string {
  const view = new DataView(new ArrayBuffer(4));
  view.setFloat32(0, value, true);
  return `0x${view.getUint32(0, true).toString(16).padStart(8, "0")}`;
}

function gltfRotationOfKey(key: number): Quaternion {
  const [x, y, z, w] = solinaWaitTrack.rotations[key]!;
  return new Quaternion(x, y, z, w);
}

function nativeOrderBitsOf(rotation: Quaternion): string {
  return [rotation.x, rotation.z, rotation.y, rotation.w].map(float32Bits).join();
}

function blendOfRow(row: BlendSampleRow): Quaternion {
  const from = gltfRotationOfKey(row.key), next = gltfRotationOfKey(row.next);
  const to = row.next === 0 ? nativeWrapRotationTarget(from, next) : next;
  return blendNativeRotationToRef(from, to, row.alpha, new Quaternion());
}

function mismatchOfRow(row: BlendSampleRow, rotation: Quaternion): string[] {
  const bits = nativeOrderBitsOf(rotation);
  return bits === row.quatBits.join() ? [] : [`time ${row.time} key ${row.key} next ${row.next}: ${bits} != ${row.quatBits.join()}`];
}

describe(`native rotation blend at x87 53-bit precision (${rw17AddendumSource} q4 0fd2bd9d claim RW17-4, blend-samples.json)`, () => {
  it("gives the client's float32 bits in all four components of the 138 blended Solina_brother Wait track 0 samples, the wrap step included", () => {
    const blendedRows = blendSamples.rows.filter(row => row.result !== "key");
    expect(blendedRows).toHaveLength(138);
    expect(blendedRows.some(row => row.next === 0)).toBe(true);
    expect(blendedRows.flatMap(row => mismatchOfRow(row, blendOfRow(row)))).toEqual([]);
  });

  it("gives the client's float32 bits in all 148 samples when the loop playback seeks each sample time, the 10 key times included", () => {
    expect(blendSamples.rows).toHaveLength(148);
    withCaseTrack(solinaWaitTrack, "loop", (playback, target) => {
      expect(blendSamples.rows.flatMap(row => {
        playback.seek(row.time / solinaWaitTrack.rate);
        return mismatchOfRow(row, target.rotationQuaternion);
      })).toEqual([]);
    });
  });

  it("rounds the native-order dot to float32 once, so the key pairs 4, 7 and 22 hold at 0x3f7fffff and 24 and 76 blend at 0x3f7ffffe", () => {
    const halfwayRows = blendSamples.rows.filter(sample => [4, 7, 22, 24, 76].includes(sample.key) && sample.alpha === .5);
    expect([...new Set(halfwayRows.map(row => row.key))]).toEqual([4, 7, 22, 24, 76]);
    for (const row of halfwayRows) {
      expect(float32Bits(nativeOrderRotationDot(gltfRotationOfKey(row.key), gltfRotationOfKey(row.next)))).toBe(row.dotStoredOnceBits);
      expect(blendOfRow(row).equals(gltfRotationOfKey(row.key))).toBe(row.result === "held");
    }
  });

  it("reads its thresholds from the committed Engine.dll recipe and refuses a row whose value differs from its bytes", () => {
    expect(parseNativeRotationBlendConstants(committedRecipe)).toEqual({ heldDotThreshold: 0.9999998807907104, linearDotThreshold: 0.550000011920929,
      normalizeLengthSquaredMinimum: 9.999999747378752e-6, degenerateResultNativeZ: 0.10000000149011612 });
    const tampered = { ...committedRecipe, constants: committedRecipe.constants.map((row, index) => index === 1 ? { ...row, value: .55 } : row) };
    expect(() => parseNativeRotationBlendConstants(tampered)).toThrow("value differs from its bytes");
  });

  it("writes native (0, 0, the f32 at 0x1089df54, 0) when the blended squared length is below the minimum or unordered (0x106ae23b)", () => {
    const degenerate = new Quaternion(0, Math.fround(.1), 0, 0).asArray();
    expect(blendNativeRotationToRef(new Quaternion(0, 0, 0, 1), new Quaternion(0, 0, 0, -1), .5, new Quaternion()).asArray()).toEqual(degenerate);
    expect(blendNativeRotationToRef(new Quaternion(0, 0, 0, 1), new Quaternion(Number.NaN, 0, 0, 0), .5, new Quaternion()).asArray()).toEqual(degenerate);
  });
});
