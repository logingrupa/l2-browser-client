import { describe, expect, it } from "vitest";
import { parsePlayerMeshTypeOfClass, playerMeshTypeOfClass } from "../../src/assets/native/playerMeshTypeOfClass";

const fighterMeshClass = "LineageWarrior.MFighter";

describe("player mesh type of class", () => {
  it("reads the 14 skillsoundgrp caster mesh types from the combat sound route recipe", () => {
    expect(playerMeshTypeOfClass.size).toBe(14);
    expect(playerMeshTypeOfClass.get(fighterMeshClass)).toBe(0);
    expect(playerMeshTypeOfClass.get("LineageWarrior.FDwarf")).toBe(5);
    expect(playerMeshTypeOfClass.get("LineageWarrior.FShaman")).toBe(13);
  });

  it("refuses a recipe without caster indexed routes, a repeated mesh class and routes that disagree on the mesh types", () => {
    const route = (role: string, meshTypes: readonly unknown[]) => ({ table: "skillsoundgrp", role, meshTypes });
    const fighter = { meshType: 0, meshClass: fighterMeshClass };
    expect(() => parsePlayerMeshTypeOfClass({})).toThrow("has no casterIndexedRoutes list");
    expect(() => parsePlayerMeshTypeOfClass({ casterIndexedRoutes: [] })).toThrow("has no skillsoundgrp caster indexed route");
    expect(() => parsePlayerMeshTypeOfClass({ casterIndexedRoutes: [route("cast", [fighter, { ...fighter, meshType: 1 }])] })).toThrow("repeats mesh class");
    expect(() => parsePlayerMeshTypeOfClass({ casterIndexedRoutes: [route("cast", [fighter]), route("shot", [{ ...fighter, meshType: 1 }])] }))
      .toThrow("disagree on the mesh types");
  });
});
