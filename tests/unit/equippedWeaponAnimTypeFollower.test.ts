import { describe, expect, it, vi } from "vitest";
import type { WeaponHandnessOfItem } from "../../src/assets/native/weapongrpHandness";
import { createEquippedWeaponAnimTypeFollower, followEntityEquippedWeaponAnimType } from "../../src/runtime/equippedWeaponAnimTypeFollower";
import type { WorldEntity, WorldEvent } from "../../src/world/worldTypes";

const servedHandnessOneItemId = 7826;
const handnessOneWeapon: WeaponHandnessOfItem = itemId => Promise.resolve(itemId === servedHandnessOneItemId
  ? { status: "listed", record: { tag: 0, handness: 1, addBone: 0 } } : { status: "unlisted" });
const oneHanded: WorldEntity["equipment"] = { "body-part:7": servedHandnessOneItemId };
const localPlayer: WorldEntity = { id: "local-player", kind: "local-player", displayName: "Fixture", health: 100, maximumHealth: 100,
  position: { x: 0, y: 0, z: 0 }, orientationRadians: 0, animation: "idle" };
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

describe("equipped weapon anim type follower", () => {
  it("reads WT_HAND bare-handed and WT_1HS for a sole handness 1 weapon, once per hand slot change", async () => {
    const reads = vi.fn();
    const follower = createEquippedWeaponAnimTypeFollower(handnessOneWeapon, "fixture-failed", "player", reads);
    expect(follower.follow(undefined)).toBe(true);
    expect(follower.current()).toBeNull();
    await settle();
    expect(follower.current()).toEqual({ status: "resolved", weaponType: 0 });
    expect(follower.follow(oneHanded)).toBe(true);
    expect(follower.follow(oneHanded)).toBe(false);
    await settle();
    expect(follower.current()).toEqual({ status: "resolved", weaponType: 1 });
    expect(reads).toHaveBeenCalledTimes(2);
  });

  it("reads nothing again when only an armor slot changes beside the weapon", async () => {
    const reads = vi.fn();
    const follower = createEquippedWeaponAnimTypeFollower(handnessOneWeapon, "fixture-failed", "player", reads);
    follower.follow(oneHanded);
    await settle();
    expect(follower.follow({ ...oneHanded, "body-part:6": 26 })).toBe(false);
    expect(follower.follow({ ...oneHanded, "body-part:10": 22 })).toBe(false);
    expect(follower.current()).toEqual({ status: "resolved", weaponType: 1 });
    expect(reads).toHaveBeenCalledOnce();
  });

  it("drops a superseded or stopped read and names a failed read with its prefix", async () => {
    let releaseSlowRead!: () => void;
    const slowThenFailing: WeaponHandnessOfItem = itemId => itemId === servedHandnessOneItemId
      ? new Promise(resolve => { releaseSlowRead = () => resolve({ status: "listed", record: { tag: 0, handness: 1, addBone: 0 } }); })
      : Promise.reject(new Error("weapongrp unavailable"));
    const follower = createEquippedWeaponAnimTypeFollower(slowThenFailing, "fixture-failed", "player");
    follower.follow(oneHanded);
    follower.follow({ "body-part:7": 1 });
    await settle();
    releaseSlowRead(); await settle();
    expect(follower.current()).toEqual({ status: "unresolved", reason: "fixture-failed: weapongrp unavailable" });
    follower.stop();
    expect(follower.follow(undefined)).toBe(false);
  });

  it("follows the spawned and updated equipment of one entity through the adapter until released", async () => {
    const listeners = new Set<(event: WorldEvent) => void>();
    const adapter = { subscribe: (listener: (event: WorldEvent) => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; } };
    const follower = createEquippedWeaponAnimTypeFollower(handnessOneWeapon, "fixture-failed", "player");
    const release = followEntityEquippedWeaponAnimType(adapter, [{ type: "spawn", entity: localPlayer, collision: null }], localPlayer.id, follower);
    await settle();
    expect(follower.current()).toEqual({ status: "resolved", weaponType: 0 });
    for (const listener of listeners) listener({ type: "update", entity: { ...localPlayer, id: "other", equipment: oneHanded } });
    await settle();
    expect(follower.current()).toEqual({ status: "resolved", weaponType: 0 });
    for (const listener of listeners) listener({ type: "update", entity: { ...localPlayer, equipment: oneHanded } });
    await settle();
    expect(follower.current()).toEqual({ status: "resolved", weaponType: 1 });
    release();
    expect(listeners.size).toBe(0);
  });
});
