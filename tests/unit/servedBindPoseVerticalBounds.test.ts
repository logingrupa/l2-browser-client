import { existsSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { GetEnvironmentBRDFTexture } from "@babylonjs/core/Misc/brdfTextureTools";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { NativeActor } from "../../src/assets/native/NativeActor";
import type { AssetPackage } from "../../src/assets/package/readAssetPackage";
import { nativeNpcCharacterProfile } from "../../src/runtime/sandboxNpcAppearances";
import { unlistedActorMaterialPrograms } from "../fixtures/actorMaterialProgramsFixture";
import { readServedModelArchive, servedModelArchivePath } from "../support/servedModelArchive";
import { bindPoseVerticalBoundsAtUnitActorScale } from "../browser/support/servedBindPoseVerticalBounds";
import { readServedSandboxTargetModel, readServedSandboxTargetProfile } from "../browser/support/servedSandboxRecords";

const servedTargetModelId = existsSync("public/l2/catalog.json") ? readServedSandboxTargetModel().id : null;
const servedTargetArchivePresent = servedTargetModelId !== null && servedModelArchivePath(servedTargetModelId) !== null;

describe.skipIf(!servedTargetArchivePresent)("bind pose vertical bounds of the served sandbox target archive", () => {
  let engine: NullEngine, scene: Scene, archive: AssetPackage, actor: NativeActor;
  beforeEach(async () => {
    engine = new NullEngine(); scene = new Scene(engine); GetEnvironmentBRDFTexture(scene);
    archive = await readServedModelArchive(servedTargetModelId!);
    actor = await NativeActor.create(scene, archive, unlistedActorMaterialPrograms, new AbortController().signal);
  });
  afterEach(() => { actor.dispose(); scene.dispose(); engine.dispose(); });

  it("equals the vertical bounds the loaded native actor measures in its bind pose at unit actor scale", () => {
    const measured = actor.measureBounds();
    const derived = bindPoseVerticalBoundsAtUnitActorScale(archive);
    expect(derived.minimumY).toBeCloseTo(measured.min.y, 5);
    expect(derived.maximumY).toBeCloseTo(measured.max.y, 5);
  });

  it("scales by the served DrawScale times the source up DrawScale3D under a yawed placement, as the runtime places the NPC", () => {
    const profile = readServedSandboxTargetProfile(), derived = bindPoseVerticalBoundsAtUnitActorScale(archive);
    const placement = new TransformNode("served target placement", scene);
    placement.scaling.copyFrom(nativeNpcCharacterProfile(profile, async () => archive).actorScale!);
    placement.rotation.y = Math.PI / 3;
    actor.root.parent = placement;
    const measured = actor.measureBounds(), actorScaleY = profile.drawScale * profile.drawScale3D[2];
    expect(measured.min.y).toBeCloseTo(derived.minimumY * actorScaleY, 5);
    expect(measured.max.y).toBeCloseTo(derived.maximumY * actorScaleY, 5);
  });
});
