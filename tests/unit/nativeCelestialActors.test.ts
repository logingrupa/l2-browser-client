import { describe, expect, it } from "vitest";
import { CELESTIAL_ACTOR_DRAW_TYPE, parseNativeCelestialRoster } from "../../src/scene/world/nativeCelestialActors";
import { celestialActorRecord, celestialSkyMaterialEntry, celestialSkySnapshot, db30CelestialActorRecords } from "../support/celestialSnapshotFixture";

describe("shared sky celestial actor roster (sky.json v5)", () => {
  it("reads the staged sun and moons in level order with their tick and billboard inputs and their listed skin programs", () => {
    const roster = parseNativeCelestialRoster(celestialSkySnapshot(db30CelestialActorRecords(),
      [celestialSkyMaterialEntry("L2_Skies.FlareSet.Sun01", "a".repeat(64))]));
    expect(roster.actors.map(actor => [actor.object, actor.body, actor.levelActorIndex, actor.drawnSkin, actor.radius, actor.environmentType])).toEqual([
      ["skylevel.NSun0", "sun", 3, "L2_Skies.FlareSet.Sun01", 350, null], ["skylevel.NMoon4", "moon", 4, "L2_Skies.moon.3", 245, 2],
      ["skylevel.NMoon1", "moon", 6, "L2_Skies.moon.0", 245, 1], ["skylevel.NMoon0", "moon", 8, "L2_Skies.moon.Default_Moon", 245, 0]]);
    expect(roster.actors[0]).toMatchObject({ scaleProperty: 1, drawScale3D: { x: 1, y: 1, z: 1 }, sizingTextureUSize: 32, hidden: false });
    expect(roster.materials.get("l2_skies.flareset.sun01")?.programMaterialId).toBe("a".repeat(64));
  });

  it("pins the DB-30 DrawType 13 render requirement", () => {
    expect(CELESTIAL_ACTOR_DRAW_TYPE.value).toBe(13);
    expect(CELESTIAL_ACTOR_DRAW_TYPE.provenance).toContain("69f6e03a");
  });

  it.each([
    ["a DrawType other than 13", { DrawType: 1 }, "DrawType is 1, not 13"],
    ["bStatic", { bStatic: true }, "is bStatic"],
    ["empty Skins", { Skins: [] }, "has no Skins"],
    ["a sizing texture that is not staged", { Texture: { class: "Texture", object: "Engine.Other" } }, "is not a staged sizing texture"],
    ["a moon without an integer EnvType", { EnvType: null }, "skylevel.NMoon0 EnvType must be an integer."],
  ])("refuses %s", (_case, fieldOverrides, message) => {
    const actors = [celestialActorRecord({ object: "skylevel.NMoon0", levelActorIndex: 8, fieldOverrides })];
    expect(() => parseNativeCelestialRoster(celestialSkySnapshot(actors))).toThrow(message);
  });

  it("refuses an actor whose fields differ from its body's staged field set, a drawn skin that is not Skins[0] and an unordered roster", () => {
    const sun = celestialActorRecord({ object: "skylevel.NSun0", levelActorIndex: 3, fieldOverrides: { EnvType: 0 } });
    expect(() => parseNativeCelestialRoster(celestialSkySnapshot([sun]))).toThrow("must stage exactly the sun fields");
    const moon = { ...celestialActorRecord({ object: "skylevel.NMoon0", levelActorIndex: 8 }), drawnSkin: "L2_Skies.moon.0" };
    expect(() => parseNativeCelestialRoster(celestialSkySnapshot([moon]))).toThrow("is not Skins[0]");
    expect(() => parseNativeCelestialRoster(celestialSkySnapshot([...db30CelestialActorRecords()].reverse()))).toThrow("ascending level actor order");
  });
});
