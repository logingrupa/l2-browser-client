import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { environmentFogPresetRange, environmentFogPresetSlot } from "../../src/materials/ue2/model/fog";
import { createCameraEnvironmentEvaluator } from "../../src/scene/world/cameraEnvironment";
import { createCameraFogTransition } from "../../src/scene/world/cameraFogTransition";
import { buildViewFogScene } from "../../src/scene/world/viewFogScene";
import { createViewPhysicsVolumeSelection } from "../../src/scene/world/viewPhysicsVolumes";
import { emptyPartitionNodes } from "../support/emptyPartitionNodes";
import { heldViewLevels } from "../support/heldViewLevels";
import { convertedEnvironmentFogRanges, decodedFogWorkedCaseRecords, fogWorkedCaseTileRecords, frameInZone } from "../support/fogWorkedCaseFixture";
import { shippedWaterVolumeFogTuple } from "../support/worldTimeOfDayFixture";

interface MainViewFrame {
  readonly point: readonly [number, number, number];
  readonly zoneIndex: number;
  readonly zoneActor: string;
  readonly hour: number;
  readonly frameNumber: number;
  readonly fogEnable: boolean;
  readonly managerAfter: { readonly targetColor: readonly number[]; readonly targetStart: number; readonly targetEnd: number; readonly outputColor: readonly number[];
    readonly outputStart: number; readonly outputEnd: number; readonly remaining: number };
  readonly renderDelta: number;
  readonly retainedFog: readonly { readonly exportIndex: number; readonly weight: number }[];
}

const fixture = JSON.parse(readFileSync(new URL("../fixtures/environment/main-view-fog-db11-fixtures.json", import.meta.url), "utf8")) as
  { readonly source: { readonly files: Record<string, string> }; readonly mainViewFrames: readonly MainViewFrame[] };
const records = decodedFogWorkedCaseRecords(fogWorkedCaseTileRecords("20_21"));
const preset = environmentFogPresetRange(convertedEnvironmentFogRanges(), environmentFogPresetSlot(8, false));
const levelActorSlotOf = (exportIndex: number) => records.fogInfos.find(fogInfo => fogInfo.exportIndex === exportIndex)!.levelActorSlot!;
const inTickOrder = (retained: readonly { readonly exportIndex: number; readonly weight: number }[]) =>
  [...retained].sort((first, second) => levelActorSlotOf(first.exportIndex) - levelActorSlotOf(second.exportIndex));

function replay(frame: MainViewFrame) {
  const transition = createCameraFogTransition(preset, 1);
  const evaluator = createCameraEnvironmentEvaluator(transition, { preset, fogInfoRangeSlot: preset.slot, entryMapMode: 0, viewportFogFlag: true, waterVolumeFog: shippedWaterVolumeFogTuple });
  const scene = buildViewFogScene([{ tileId: "20_21", role: "view-tile", records,
    visibility: { frame: () => frameInZone(frame.zoneIndex), partitionNodes: emptyPartitionNodes, nodeRangeVisible: () => true, nodeRangeListed: () => true } }]);
  const [x, y, z] = frame.point;
  const sources = { hour: frame.hour, referencePawnSourcePosition: { x, y, z }, hazeColour: () => ({ status: "unresolved", reason: "fixture-without-haze" }) as const,
    deltaSeconds: Math.fround(frame.renderDelta), rootVolume: createViewPhysicsVolumeSelection(), levels: heldViewLevels("20_21") };
  let environment = evaluator.advance(scene, sources);
  for (let frameNumber = 2; frameNumber <= frame.frameNumber; frameNumber += 1) environment = evaluator.advance(scene, sources);
  return { environment, state: transition.state };
}

describe("DB-11 cold main-view fog frames on 20_21 (Engine.dll 0x1065e940 replayed by REA)", () => {
  it("pins the main-view fixtures by sha256", () => {
    expect(fixture.source.files["fixtures/native-main-fixtures.json"]).toBe("8194e583d68c4aff5ac1fd6589460e0911c20677859e26b172ea648e665662d9");
    expect(fixture.mainViewFrames).toHaveLength(8);
  });

  it.each(fixture.mainViewFrames.map(frame => [frame.zoneActor, frame.frameNumber, frame] as const))("replays %s frame %i bit for bit, its retained list in DB-25 tick order", (_, __, frame) => {
    const { environment, state } = replay(frame);
    const after = frame.managerAfter;
    expect({ targetColour: state.targetColourBgra, targetStart: state.targetStart, targetEnd: state.targetEnd, colour: state.colourBgra, start: state.start, end: state.end,
      remaining: state.remaining }).toEqual({ targetColour: after.targetColor, targetStart: after.targetStart, targetEnd: after.targetEnd, colour: after.outputColor,
      start: after.outputStart, end: after.outputEnd, remaining: after.remaining });
    expect(environment.fog.enabled).toBe(frame.fogEnable);
    const retained = environment.retainedFogInfos.status === "listed" ? environment.retainedFogInfos.fogInfos : [];
    expect(retained.map(entry => ({ exportIndex: entry.fogInfo.exportIndex, weight: entry.weight }))).toEqual(inTickOrder(frame.retainedFog.map(entry => ({
      exportIndex: entry.exportIndex, weight: entry.weight }))));
  });

  it("weights L2FogInfo118 at the f32 distance to exactly 0.16230468451976776", () => {
    const { environment } = replay(fixture.mainViewFrames[0]!);
    const retained = environment.retainedFogInfos.status === "listed" ? environment.retainedFogInfos.fogInfos : [];
    expect(retained.find(entry => entry.fogInfo.exportIndex === 10731)!.weight).toBe(0.16230468451976776);
  });
});
