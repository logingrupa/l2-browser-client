type SourcePair = readonly [number, number];
type SourceTriple = readonly [number, number, number];
type WordTriple = readonly [string, string, string];
type TriangleWords = readonly [WordTriple, WordTriple, WordTriple];

export type Sm3SecondTriangleSteps =
  | {
    readonly outcome: "farther-than-first-hit";
    readonly raisedCrossVertices: TriangleWords;
    readonly raisedPlaneAnchor: WordTriple;
    readonly normal: WordTriple;
    readonly planeDistance: string;
    readonly planePointZ: string;
    readonly squaredDistanceOfPlanePoint: string;
    readonly squaredDistanceOfFirstHit: string;
  }
  | {
    readonly outcome: "skipped-by-motion-epsilon";
    readonly raisedCrossVertices: TriangleWords;
  };

export interface Sm3SeamPlaneSteps {
  readonly g15Line: number;
  readonly windowQuad: SourcePair;
  readonly edgeTurn: 0;
  readonly hitTriangleWorldVertices: TriangleWords;
  readonly start: SourceTriple;
  readonly end: SourceTriple;
  readonly extent: SourceTriple;
  readonly normal: WordTriple;
  readonly planeDistance: string;
  readonly endAlongNormal: string;
  readonly lineAlongNormal: string;
  readonly timeFromEnd: string;
  readonly planePointZ: string;
  readonly timeBeforePullback: string;
  readonly timeAfterPullback: string;
  readonly hitZ: string;
  readonly exactPlaneTimeOfEarlierPort: string;
  readonly secondTriangle: Sm3SecondTriangleSteps;
}

export const sm3Source = {
  batchManifest: "rea-in/20261227-seam-sm3 manifest 0abb49ae",
  answer: "q1.json",
  answerSha256: "67cd16ee0d160e0b53b81be754c758286152b9aa211f16be48d197a1f937bfc3",
  captures: ["line26-x87.jsonl", "line28-x87.jsonl"],
  stepAddresses: {
    normal: "Core.dll 0x1014e0e4-0x1014e0f2",
    planeDistance: "Engine.dll 0x10721313",
    endAlongNormal: "Engine.dll 0x10585c27",
    lineAlongNormal: "Engine.dll 0x10585c4a",
    timeFromEnd: "Engine.dll 0x10585c52",
    planePointZ: "Engine.dll 0x10585c91",
    timeBeforePullback: "Engine.dll 0x1072183a",
    timeAfterPullback: "Engine.dll 0x10721866, 0x10721878",
    hitZ: "Engine.dll 0x107218bf",
  },
  secondTriangleStepAddresses: {
    raisedCrossVertices: "Engine.dll 0x10719cd3-0x10719d09, A [eax], B [edx], C [ecx]",
    raisedPlaneAnchor: "Engine.dll 0x10721a38-0x10721a42",
    planeDistance: "Engine.dll 0x10721a49",
    motionEpsilonSkip: "Engine.dll 0x107219f2",
    squaredDistances: "Core.dll 0x1010ca79, compared at Engine.dll 0x10721b08 before the second triangle's edge tests",
  },
} as const;

export const sm3SeamPlaneSteps: readonly Sm3SeamPlaneSteps[] = [
  {
    g15Line: 26, windowQuad: [191, 190], edgeTurn: 0,
    hitTriangleWorldVertices: [["c8002000", "47bf8000", "c59d02d6"], ["c8000000", "47bf8000", "c572c5ab"], ["c8000000", "47bfc000", "c572c5ab"]],
    start: [-131136, 98112, 4000], end: [-131136, 98112, -9000], extent: [9, 9, 23],
    normal: ["bf7e66c3", "00000000", "3de483d1"], planeDistance: "47fd8f56", endAlongNormal: "47fc9074", lineAlongNormal: "44b55117",
    timeFromEnd: "3eb3ef09", planePointZ: "c58a7af6", timeBeforePullback: "3f26087b", timeAfterPullback: "3f2605f6", hitZ: "c58a76f6",
    exactPlaneTimeOfEarlierPort: "3f2605e2",
    secondTriangle: {
      outcome: "farther-than-first-hit",
      raisedCrossVertices: [["c8002000", "47bf8000", "c59c4ad6"], ["c8000000", "47bfc000", "c57155ab"], ["c8002000", "47bfc000", "c59c4ad6"]],
      raisedPlaneAnchor: ["c8000000", "47bfc000", "c57155ab"],
      normal: ["bf7e66c3", "00000000", "3de483d1"], planeDistance: "47fd8f56", planePointZ: "c58a7af6",
      squaredDistanceOfPlanePoint: "4c8796f0", squaredDistanceOfFirstHit: "4c8792d2",
    },
  },
  {
    g15Line: 28, windowQuad: [191, 191], edgeTurn: 0,
    hitTriangleWorldVertices: [["c8002000", "47bfc000", "c59d02d6"], ["c8000000", "47bfc000", "c572c5ab"], ["c8000000", "47c00000", "c55eb0d5"]],
    start: [-131136, 98240, 4000], end: [-131136, 98240, -9000], extent: [9, 9, 23],
    normal: ["bf74f95c", "be8a16c5", "3ddc0bfd"], planeDistance: "47c072a4", endAlongNormal: "47bf7492", lineAlongNormal: "44ae9903",
    timeFromEnd: "3eba4332", planePointZ: "c585756f", timeBeforePullback: "3f22de67", timeAfterPullback: "3f22dbe2", hitZ: "c5857170",
    exactPlaneTimeOfEarlierPort: "3f22dc01",
    secondTriangle: {
      outcome: "skipped-by-motion-epsilon",
      raisedCrossVertices: [["c8002000", "47bfc000", "c59c4ad6"], ["c8000000", "47c00000", "c55d40d5"], ["c8002000", "47800000", "c59c4ad6"]],
    },
  },
];

export function float32HexWord(value: number): string {
  const view = new DataView(new ArrayBuffer(4));
  view.setFloat32(0, value);
  return view.getUint32(0).toString(16).padStart(8, "0");
}
