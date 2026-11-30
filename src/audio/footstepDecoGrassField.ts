export const DECO_GRASS_APPROXIMATION_LABEL = "approximation of native deco instance count - browser does not render decorations";
const SAMPLE_POINTS_PER_AXIS = 16;

export interface FootstepDecoGrassReading {
  readonly status: "sampled" | "outside-terrain";
  readonly expected: number;
  readonly threshold: number;
  readonly grass: boolean;
  readonly sector: number | null;
  readonly quad: readonly [number, number] | null;
}
export interface FootstepDecoGrassField {
  readonly manifestSha256: string;
  readonly ruleId: string;
  readonly label: string;
  readonly terrain: string;
  readonly radius: number;
  readonly threshold: number;
  readonly quads: readonly [number, number];
  read(nativeX: number, nativeY: number): FootstepDecoGrassReading;
}
export interface FootstepDecoGrassGeometry {
  readonly terrain: string;
  readonly quads: readonly [number, number];
  readonly quadSize: readonly [number, number];
  readonly origin: readonly [number, number];
  readonly sectors: readonly (readonly [number, number, number, number])[];
  readonly perQuad: ArrayLike<number>;
  readonly radius: number;
  readonly threshold: number;
}

function requireMatch(value: unknown, message: string): asserts value { if (!value) throw Error(`Deco-grass footstep field: ${message}`); }
const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const integer = (value: unknown): value is number => Number.isSafeInteger(value);

export function createFootstepDecoGrassField(geometry: FootstepDecoGrassGeometry, identity: { manifestSha256: string; ruleId: string }): FootstepDecoGrassField {
  const [quadsX, quadsY] = geometry.quads, [sizeX, sizeY] = geometry.quadSize, [originX, originY] = geometry.origin;
  requireMatch(integer(quadsX) && integer(quadsY) && quadsX > 0 && quadsY > 0 && geometry.perQuad.length === quadsX * quadsY &&
    finite(sizeX) && finite(sizeY) && sizeX > 0 && sizeY > 0 && finite(originX) && finite(originY) &&
    finite(geometry.radius) && geometry.radius > 0 && finite(geometry.threshold) && geometry.threshold > 0 && geometry.sectors.length > 0,
  "invalid geometry");
  const rects = geometry.sectors.map(([ox, oy, qx, qy]) => {
    requireMatch([ox, oy, qx, qy].every(integer) && ox >= 0 && oy >= 0 && qx > 0 && qy > 0 && ox + qx <= quadsX && oy + qy <= quadsY, "sector outside the grid");
    return { ox, oy, qx, qy, x0: originX + ox * sizeX, y0: originY + oy * sizeY, x1: originX + (ox + qx) * sizeX, y1: originY + (oy + qy) * sizeY };
  });
  const cell = 2 * geometry.radius / SAMPLE_POINTS_PER_AXIS, weight = cell * cell / (sizeX * sizeY);
  return {
    manifestSha256: identity.manifestSha256, ruleId: identity.ruleId, label: DECO_GRASS_APPROXIMATION_LABEL, terrain: geometry.terrain,
    radius: geometry.radius, threshold: geometry.threshold, quads: [quadsX, quadsY],
    read(x, y) {
      const qx = Math.floor((x - originX) / sizeX), qy = Math.floor((y - originY) / sizeY);
      if (!finite(x) || !finite(y) || qx < 0 || qy < 0 || qx >= quadsX || qy >= quadsY) {
        return { status: "outside-terrain", expected: 0, threshold: geometry.threshold, grass: false, sector: null, quad: null };
      }
      let sector = 0, best = Infinity;
      for (const [index, rect] of rects.entries()) {
        const dx = Math.max(rect.x0 - x, 0, x - rect.x1), dy = Math.max(rect.y0 - y, 0, y - rect.y1), distance = dx * dx + dy * dy;
        if (distance < best) { best = distance; sector = index; if (distance === 0) break; }
      }
      const rect = rects[sector]!, r = geometry.radius;
      let expected = 0;
      for (let row = 0; row < SAMPLE_POINTS_PER_AXIS; row++) {
        const offsetY = -r + (row + .5) * cell;
        for (let column = 0; column < SAMPLE_POINTS_PER_AXIS; column++) {
          const offsetX = -r + (column + .5) * cell;
          if (offsetX * offsetX + offsetY * offsetY > r * r) continue;
          const sx = Math.floor((x + offsetX - originX) / sizeX), sy = Math.floor((y + offsetY - originY) / sizeY);
          if (sx < rect.ox || sy < rect.oy || sx >= rect.ox + rect.qx || sy >= rect.oy + rect.qy) continue;
          expected += geometry.perQuad[sy * quadsX + sx]! * weight;
        }
      }
      return { status: "sampled", expected, threshold: geometry.threshold, grass: expected >= geometry.threshold, sector, quad: [qx, qy] };
    },
  };
}
