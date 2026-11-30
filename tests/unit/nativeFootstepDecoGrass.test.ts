import { describe, expect, it } from "vitest";
import {
  createFootstepDecoGrassField, DECO_GRASS_APPROXIMATION_LABEL, type FootstepDecoGrassGeometry,
} from "../../src/audio/footstepDecoGrassField";

const identity = { manifestSha256: "a".repeat(64), ruleId: "rule" };
const geometry = (patch: Partial<FootstepDecoGrassGeometry> = {}): FootstepDecoGrassGeometry => ({ terrain: "20_20.TerrainInfo0", quads: [4, 4],
  quadSize: [128, 128], origin: [0, 65536], sectors: [[0, 0, 4, 4]], perQuad: new Float32Array(16).fill(4), radius: 64, threshold: 2, ...patch });
const sampledCircleAreaInQuads = (() => { let inside = 0; for (let i = 0; i < 16; i++) for (let j = 0; j < 16; j++) {
  const x = -64 + (i + .5) * 8, y = -64 + (j + .5) * 8; if (x * x + y * y <= 64 * 64) inside++; } return inside * 64 / (128 * 128); })();

describe("expected deco-instance field (approximation of native deco instance count)", () => {
  it("integrates per-quad density over the 64-unit XY circle and gates GRASS at an expectation of 2", () => {
    expect(sampledCircleAreaInQuads).toBeCloseTo(Math.PI / 4, 1);
    const field = createFootstepDecoGrassField(geometry(), identity);
    expect(field).toMatchObject({ radius: 64, threshold: 2, label: DECO_GRASS_APPROXIMATION_LABEL, quads: [4, 4] });
    const centre = field.read(256, 65536 + 256);
    expect(centre).toMatchObject({ status: "sampled", sector: 0, quad: [2, 2], grass: true });
    expect(centre.expected).toBeCloseTo(4 * sampledCircleAreaInQuads, 9);
    const sparse = createFootstepDecoGrassField(geometry({ perQuad: new Float32Array(16).fill(2) }), identity).read(256, 65536 + 256);
    expect(sparse.expected).toBeCloseTo(2 * sampledCircleAreaInQuads, 9); expect(sparse.grass).toBe(false);
  });

  it("counts only the nearest sector, like GetDecoLayerAlpha, and reads outside the terrain as no instances", () => {
    const field = createFootstepDecoGrassField(geometry({ sectors: [[0, 0, 2, 4], [2, 0, 2, 4]] }), identity);
    const edge = field.read(255.999, 65536 + 256);
    expect(edge.sector).toBe(0); expect(edge.expected).toBeCloseTo(4 * sampledCircleAreaInQuads / 2, 1);
    expect(field.read(256.001, 65536 + 256).sector).toBe(1);
    for (const [x, y] of [[-1, 65600], [600, 65600], [10, 65535], [Number.NaN, 65600]] as const) {
      expect(field.read(x, y)).toEqual({ status: "outside-terrain", expected: 0, threshold: 2, grass: false, sector: null, quad: null });
    }
  });

  it("rejects malformed geometry", () => {
    for (const patch of [{ quads: [0, 4] }, { perQuad: new Float32Array(3) }, { quadSize: [0, 128] }, { sectors: [[0, 0, 5, 4]] }, { sectors: [] }]) {
      expect(() => createFootstepDecoGrassField(geometry(patch as Partial<FootstepDecoGrassGeometry>), identity)).toThrow("Deco-grass footstep field");
    }
  });
});
