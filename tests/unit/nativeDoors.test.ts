import { afterEach, describe, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Color3 } from "@babylonjs/core/Maths/math.color";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { NativeMover } from "../../src/scene/world/nativeMovers";
import type { NativeMoverRecord } from "../../src/scene/world/nativeMoverManifest";
import { createNativeDoorInteractions } from "../../src/scene/world/nativeDoorInteractions";
import { NativeSliceAdapter } from "../../src/world/NativeSliceAdapter";
import type { WorldNavigation } from "../../src/world/WorldNavigation";
import type { WorldCommand } from "../../src/world/worldTypes";
import type { WorldPosition } from "../../src/world/sourceFrame";
import { createMovementPresenter } from "../../src/scene/world/movement/movementPresenter";
import { sourcePositionToWorld } from "../../src/world/sourceFrame";
import { boxVolumeWorld, committedMoveTypes, floorSlab, pawnRules, sourcedHumanFighterSpeed, standingPawnValidateLocationGate } from "../fixtures/movement/pawnWorldFixtures";
import { servedCharacterZeroPresentation } from "../support/localPlayerPresentationFixture";
import { npcRunsFromFirstTick } from "../../src/scene/world/movement/core/pawnRunStart";

const releases: (() => void)[] = [];
afterEach(() => { for (const release of releases.splice(0).reverse()) release(); });
const matrix = (x = 0, y = 0, angle = 0) => Array.from(Matrix.Compose(Vector3.One(), Quaternion.RotationAxis(Vector3.Up(), angle), new Vector3(x, y, 0)).asArray());
function record(id = 194, x = 0): NativeMoverRecord {
  return { id: `interlude:20_20.Mover${id}`, modelId: "interlude:l2fortress_02_s.Fort02_indoor", serverObject: { id, realId: 20200000 + id, type: 1 },
    closedMatrix: matrix(x), openMatrix: matrix(x, 0, Math.PI / 2), moveTimeSeconds: 1, initialKey: 0, initiallyClosed: true };
}
function fixture(origin: WorldPosition = { x: .75, y: 0, z: -1.5 }) {
  const engine = new NullEngine(), scene = new Scene(engine); scene.useRightHandedSystem = true;
  releases.push(() => { scene.dispose(); engine.dispose(); });
  const material = new StandardMaterial("shared original door material", scene);
  const targets = [record(), record(195, 4)].map(source => {
    const root = new TransformNode(source.id, scene), mesh = MeshBuilder.CreateBox("source panel", { width: 1.5, height: 3, depth: .08 }, scene);
    mesh.position.set(.75, 1.5, 0); mesh.parent = root; mesh.material = material;
    return new NativeMover(source, root, [mesh]);
  });
  let blocked = false;
  const navigation: WorldNavigation = { destination: p => ({ ...p, y: 0 }), move: (from, to) => ({ position: blocked ? from : to, blocked }) };
  const adapter = new NativeSliceAdapter(origin, servedCharacterZeroPresentation, { walkSupported: false, speed: sourcedHumanFighterSpeed, collision: { radius: 9, height: 75 }, moveTypes: committedMoveTypes });
  const presenter = createMovementPresenter({ collisionWorld: boxVolumeWorld([floorSlab(0)]), rules: pawnRules,
    reportIntent: intent => adapter.dispatch(intent), validateLocationGateOf: standingPawnValidateLocationGate, pawnTraits: () => ({ isLocalPlayer: true, runStart: npcRunsFromFirstTick, flies: false }) });
  adapter.subscribe(event => { if (event.type === "move" || event.type === "stop") presenter.applyEvent(event); });
  let playerDead = false;
  adapter.subscribe(event => {
    if (event.type === "die" && event.entityId === "local-player") { playerDead = true; presenter.stopMove(event.entityId); }
    else if (event.type === "revive" && event.entityId === "local-player") playerDead = false;
  });
  const dispatch = (command: WorldCommand) => adapter.dispatch(command);
  const status: string[] = [];
  const doors = createNativeDoorInteractions(scene, targets, {
    player: () => {
      const entity = adapter.getInitialState().find(candidate => candidate.id === "local-player") ?? null;
      const pawn = presenter.inspection().pawns.find(candidate => candidate.entityId === "local-player");
      return entity && pawn ? { ...entity, position: sourcePositionToWorld(pawn.feetPosition), animation: pawn.hasMoveGoal ? "run" : entity.animation } : entity;
    }, playerDead: () => playerDead, dispatch,
    onCommand: listener => adapter.subscribeCommands(listener), onEvent: listener => adapter.subscribe(listener), paused: () => adapter.isPaused,
  }, navigation, { radius: .09, height: 1.5 }, text => status.push(text));
  releases.push(() => { doors.dispose(); adapter.dispose(); });
  return { scene, material, targets, adapter, dispatch, doors, status, block: () => { blocked = true; },
    frame(seconds = .1) { if (!adapter.isPaused) presenter.advance(seconds); doors.update(seconds); } };
}

describe("independent doors and proximity interaction", () => {
  it("highlights only the hovered leaf without changing shared materials and restores prior overlays", () => {
    const f = fixture(), first = f.targets[0]!.meshes[0]!, second = f.targets[1]!.meshes[0]!;
    const color = first.overlayColor = new Color3(.1, .2, .3); first.overlayAlpha = .45;
    f.doors.targeting.hover(first); expect(first.renderOverlay).toBe(true); expect(second.renderOverlay).toBeFalsy();
    expect(first.material).toBe(f.material); expect(second.material).toBe(f.material);
    f.doors.targeting.hover(second); expect(first.renderOverlay).toBeFalsy(); expect(first.overlayColor).toBe(color); expect(first.overlayAlpha).toBe(.45);
    expect(second.renderOverlay).toBe(true); f.doors.dispose(); expect(second.renderOverlay).toBeFalsy();
  });
  it("opens and closes one leaf independently and picks the same leaf after it moves", () => {
    const f = fixture(), first = f.targets[0]!;
    expect(f.doors.targeting.activate(first.meshes[0]!)).toBe(true);
    for (let i = 0; i < 11; i++) f.frame();
    expect(first.inspection().state).toBe("open"); expect(f.targets[1]!.inspection().state).toBe("closed");
    expect(first.distance({ x: 0, y: 0, z: -1 })).toBeLessThan(.1);
    f.doors.targeting.activate(first.meshes[0]!);
    for (let i = 0; i < 11; i++) f.frame();
    expect(first.inspection().state).toBe("closed");
  });
  it("walks into proximity before activating and stops the approach at that point", () => {
    const f = fixture({ x: .75, y: 0, z: -5 });
    f.doors.activate(f.targets[0]!.source.id);
    expect(f.doors.inspection().pendingId).toBe(f.targets[0]!.source.id); expect(f.targets[0]!.inspection().state).toBe("closed");
    for (let i = 0; i < 20; i++) f.frame();
    expect(f.targets[0]!.inspection().state).toBe("closed");
    for (let i = 0; i < 40; i++) f.frame();
    const player = f.adapter.getInitialState()[0]!;
    expect(f.targets[0]!.distance(player.position)).toBeLessThanOrEqual(2);
    expect(player.position.z).toBeGreaterThan(-2.1); expect(player.position.z).toBeLessThan(-1.8);
    expect(player.animation).toBe("idle"); expect(f.doors.inspection().pendingId).toBeNull(); expect(f.targets[0]!.inspection().state).toBe("open");
  });
  it("cancels an approach replaced by ground movement without remote activation", () => {
    const f = fixture({ x: .75, y: 0, z: -5 }); f.doors.activate(f.targets[0]!.source.id);
    f.dispatch({ type: "move-local", position: { x: -6, y: 0, z: -5 } });
    for (let i = 0; i < 100; i++) f.frame();
    expect(f.doors.inspection().pendingId).toBeNull(); expect(f.targets[0]!.inspection().state).toBe("closed");
  });
  it("rejects a blocked direct route, and cancels if an accepted approach later reports cannot-move", () => {
    const f = fixture({ x: .75, y: 0, z: -5 }); f.doors.activate(f.targets[0]!.source.id); f.block();
    f.dispatch({ type: "cannot-move", position: { x: 75, y: -500, z: 0 }, heading: 0 }); f.frame();
    expect(f.doors.inspection().pendingId).toBeNull(); expect(f.targets[0]!.inspection().state).toBe("closed");
    f.doors.activate(f.targets[0]!.source.id); expect(f.status.at(-1)).toMatch(/cannot be reached/); expect(f.doors.inspection().pendingId).toBeNull();
  });
  it("requires the same level and a living player by bDead, not by HP", () => {
    const f = fixture({ x: .75, y: 4, z: -1 }); f.doors.activate(f.targets[0]!.source.id);
    expect(f.status.at(-1)).toMatch(/same level/); expect(f.doors.inspection().pendingId).toBeNull();
    const level = fixture();
    level.dispatch({ type: "die", entityId: "local-player" }); level.doors.activate(level.targets[0]!.source.id); level.frame();
    expect(level.targets[0]!.inspection().state).toBe("closed");
    level.dispatch({ type: "revive", entityId: "local-player" }); level.dispatch({ type: "set-health", entityId: "local-player", health: 0 });
    level.doors.activate(level.targets[0]!.source.id); level.frame();
    expect(level.targets[0]!.inspection().state).not.toBe("closed");
  });
  it("walks a 0 HP player with no die to the door and opens it", () => {
    const f = fixture({ x: .75, y: 0, z: -5 });
    f.dispatch({ type: "set-health", entityId: "local-player", health: 0 });
    f.doors.activate(f.targets[0]!.source.id);
    expect(f.doors.inspection().pendingId).toBe(f.targets[0]!.source.id);
    for (let i = 0; i < 60; i++) f.frame();
    expect(f.doors.inspection().pendingId).toBeNull(); expect(f.targets[0]!.inspection().state).toBe("open");
  });
  it("cancels a pending approach on the die event, a local attack with or without the explicit local-player attacker but not an NPC attack, other target or disposal", () => {
    const f = fixture({ x: .75, y: 0, z: -5 });
    f.doors.activate(f.targets[0]!.source.id); f.dispatch({ type: "die", entityId: "local-player" });
    expect(f.doors.inspection().pendingId).toBeNull();
    f.dispatch({ type: "revive", entityId: "local-player" }); f.doors.activate(f.targets[0]!.source.id);
    f.dispatch({ type: "spawn-npc", npcId: 20001 });
    f.dispatch({ type: "attack", attackerId: f.adapter.getInitialState()[1]!.id, targetId: "local-player", flags: 0, soulshot: false });
    expect(f.doors.inspection().pendingId).toBe(f.targets[0]!.source.id);
    f.dispatch({ type: "attack", targetId: f.adapter.getInitialState()[1]!.id, flags: 0, soulshot: false }); expect(f.doors.inspection().pendingId).toBeNull();
    f.doors.activate(f.targets[0]!.source.id);
    f.dispatch({ type: "attack", attackerId: "local-player", targetId: f.adapter.getInitialState()[1]!.id, flags: 0, soulshot: false });
    expect(f.doors.inspection().pendingId).toBeNull();
    f.doors.activate(f.targets[0]!.source.id); f.doors.activate(f.targets[1]!.source.id); expect(f.doors.inspection().pendingId).toBe(f.targets[1]!.source.id);
    f.doors.dispose(); expect(f.doors.inspection().pendingId).toBeNull(); expect(f.adapter.getInitialState()[0]!.animation).toBe("idle");
  });
  it("pauses motion and resumes without a wall-clock jump", () => {
    const f = fixture(); f.doors.activate(f.targets[0]!.source.id); f.frame(.2);
    f.dispatch({ type: "set-paused", isPaused: true }); const fraction = f.targets[0]!.inspection().fraction; f.frame(5);
    expect(f.targets[0]!.inspection().fraction).toBe(fraction); f.dispatch({ type: "set-paused", isPaused: false }); f.frame(.2);
    expect(f.targets[0]!.inspection().fraction).toBeCloseTo(fraction + .2);
  });
  it("blocks a leaf sweeping through the player and resumes after the player leaves", () => {
    const f = fixture(), target = f.targets[0]!; target.requestToggle();
    target.advance(1, { position: { x: .7, y: 0, z: -.7 }, radius: .09, height: 1.5 });
    expect(target.inspection().state).toBe("blocked"); expect(target.inspection().fraction).toBe(0);
    target.advance(1, { position: { x: 4, y: 0, z: -4 }, radius: .09, height: 1.5 }); expect(target.inspection().state).toBe("open");
  });
  it("interpolates translating gate keys without changing mesh-local geometry", () => {
    const f = fixture(), root = new TransformNode("gate", f.scene), mesh = MeshBuilder.CreateBox("gate source", { width: 2, height: 2, depth: .1 }, f.scene);
    mesh.position.y = 1; mesh.parent = root; const vertices = [...mesh.getVerticesData("position")!];
    const source = { ...record(1), openMatrix: matrix(0, 1.36) }, gate = new NativeMover(source, root, [mesh]); gate.requestToggle(); gate.advance(.5);
    expect(gate.inspection().matrix[13]).toBeCloseTo(.68); expect([...mesh.getVerticesData("position")!]).toEqual(vertices);
    gate.advance(.5); expect(gate.inspection().matrix[13]).toBeCloseTo(1.36);
  });
});
