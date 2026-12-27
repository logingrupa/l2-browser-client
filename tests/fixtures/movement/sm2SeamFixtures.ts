import type { CollisionSourceVector } from "../../../src/scene/world/movement/core/collisionCell";
import { sm1TerrainLocation1520 } from "./sm1TerrainWindowFixtures";

type SourcePair = readonly [number, number];
type SourceTriple = readonly [number, number, number];

interface Sm2Source {
  readonly batchManifest: "rea-in/20261227-seam-sm2 manifest 0f438edd";
  readonly answer: string;
  readonly answerSha256: string;
  readonly capture: string;
  readonly captureSha256: string;
}

export interface Sm2Q7Quad {
  readonly source: Sm2Source;
  readonly window: SourcePair;
  readonly ownerTileId: string;
  readonly ownerQuad: SourcePair;
  readonly world: SourcePair;
  readonly mainAuthoredEdgeTurnAtWindowIndex: 0 | 1;
  readonly ownerAuthoredEdgeTurnAtOwnIndex: 0 | 1;
  readonly corners: readonly [SourceTriple, SourceTriple, SourceTriple, SourceTriple];
  readonly hitZAsIs: number;
  readonly hitZWithWindowEdgeTurnFlipped: number;
  readonly probeExtent: SourceTriple;
}

export const sm2Q7Window = { mainTileId: "20_20", origin: [-16384, 65536] as SourcePair };

export const sm2Q7InteriorQuad: Sm2Q7Quad = {
  source: { batchManifest: "rea-in/20261227-seam-sm2 manifest 0f438edd", answer: "q7.json",
    answerSha256: "edbf7aabfb30cd9d3427a71d644e8fea3cd179f8864d99659593731124d4864b",
    capture: "sm2-q7b.jsonl row 30", captureSha256: "f37056b0a701a9ab6ba5bfeaf9c6ac123e3a3d1655ad6d7d7a93e123d52d2d93" },
  window: [118, 147], ownerTileId: "19_20", ownerQuad: [246, 147], world: [-1216, 84416],
  mainAuthoredEdgeTurnAtWindowIndex: 1, ownerAuthoredEdgeTurnAtOwnIndex: 0,
  corners: [[-1280, 84352, -3664.583251953125], [-1152, 84352, -3649.442626953125], [-1152, 84480, -3655.380126953125], [-1280, 84480, -3663.098876953125]],
  hitZAsIs: -3636.4814453125, hitZWithWindowEdgeTurnFlipped: -3632.76953125, probeExtent: [9, 9, 23],
};

export const sm2Q7BorderQuad: Sm2Q7Quad = {
  source: { batchManifest: "rea-in/20261227-seam-sm2 manifest 0f438edd", answer: "q7.json",
    answerSha256: "edbf7aabfb30cd9d3427a71d644e8fea3cd179f8864d99659593731124d4864b",
    capture: "sm2-q7b.jsonl row 29", captureSha256: "f37056b0a701a9ab6ba5bfeaf9c6ac123e3a3d1655ad6d7d7a93e123d52d2d93" },
  window: [127, 129], ownerTileId: "19_20", ownerQuad: [255, 129], world: [-64, 82099.2],
  mainAuthoredEdgeTurnAtWindowIndex: 0, ownerAuthoredEdgeTurnAtOwnIndex: 0,
  corners: [[-128, 82048, -3602.239501953125], [0, 82048, -3609.958251953125], [0, 82176, -3601.348876953125], [-128, 82176, -3593.333251953125]],
  hitZAsIs: -3579.15625, hitZWithWindowEdgeTurnFlipped: -3579.037109375, probeExtent: [9, 9, 23],
};

export const sm2Q9EdgeWindow = {
  source: { batchManifest: "rea-in/20261227-seam-sm2 manifest 0f438edd", answer: "q9.json",
    answerSha256: "f594ebd79ea09337ea45b562f4d21d3be7e6bc7de4c370ef6175085f94199cf4",
    capture: "sm2-r9.jsonl settled rows", captureSha256: "3a7eb55bddf563946dff0ec2e18bd75db3a5c3983cfda73f7af640e185790bdd" },
  mainTileId: "25_20", origin: [163840, 65536] as SourcePair, anchor: [180224, 81920] as SourcePair,
  lastTerrainHitX: 196352, firstMissX: 196416, scanStep: 64, scanY: 82000,
} as const;

export const sm2Q9FlatTestTerrainLocation: CollisionSourceVector = [sm2Q9EdgeWindow.anchor[0], sm2Q9EdgeWindow.anchor[1], sm1TerrainLocation1520[2]];
