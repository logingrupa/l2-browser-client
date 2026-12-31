import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { Animation } from "@babylonjs/core/Animations/animation";
import { AnimationGroup } from "@babylonjs/core/Animations/animationGroup";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { createNativeClipPlayback, type NativeClipPlayback } from "../../src/assets/package/nativeClipPlayback";
import { createClipCueCursor } from "../../src/audio/clipCueCursor";
import { otherNotifiesAt } from "./support/nativeClipNotifyFixture";

const rw17bManifestSha256 = "e166455c1170959f68a275048045711220643b8623c22388d9c050ecb3073af2";
const rw17bSource = "rea-deliveries/20261231-skeletal-layout-rw17b manifest e166455c, q3.json 68f12a5b, q5.json 2f3d90ad";

interface NotifyEndEvent { readonly event: string; readonly channelPosition: number }
interface NotifyEndRow { readonly update: number; readonly dt: number; readonly clipAfter: string; readonly positionAfter: number; readonly events: readonly NotifyEndEvent[] }
interface NotifyEndCase {
  readonly label: string; readonly clip: string; readonly playRate: number; readonly start: { readonly position: number; readonly last14: number; readonly channelRate: number };
  readonly notifyTimesUsed: readonly number[]; readonly rows: readonly NotifyEndRow[];
}

function fixtureBytes(fileName: string): Buffer {
  return readFileSync(new URL(`../fixtures/rw17b-notify-end/${fileName}`, import.meta.url));
}

function pinnedFixtureText(fileName: string): string {
  const manifestBytes = fixtureBytes("manifest.json");
  expect(createHash("sha256").update(manifestBytes).digest("hex")).toBe(rw17bManifestSha256);
  const pinned = (JSON.parse(manifestBytes.toString("utf8")) as { files: Record<string, string> }).files[fileName];
  const bytes = fixtureBytes(fileName);
  expect(createHash("sha256").update(bytes).digest("hex")).toBe(pinned);
  return bytes.toString("utf8");
}

const notifyEndCases = (JSON.parse(pinnedFixtureText("notify-end-steps.json")) as { cases: NotifyEndCase[] }).cases;

function withNotifiedOneShot(endCase: NotifyEndCase, body: (playback: NativeClipPlayback, durationSeconds: number) => void): void {
  const frameCount = Math.round(1 / (1 - endCase.start.last14)), framesPerSecond = Math.round(endCase.start.channelRate * frameCount / endCase.playRate);
  const durationSeconds = frameCount / framesPerSecond;
  const engine = new NullEngine(), scene = new Scene(engine), group = new AnimationGroup(endCase.clip, scene);
  try {
    const animation = new Animation("Position", "position", framesPerSecond, Animation.ANIMATIONTYPE_VECTOR3);
    animation.setKeys([{ frame: 0, value: Vector3.Zero() }, { frame: frameCount - 1, value: Vector3.One() }]);
    group.addTargetedAnimation(animation, { position: Vector3.Zero() });
    body(createNativeClipPlayback(group, { durationSeconds, frameCount }, "once", 0, otherNotifiesAt(endCase.notifyTimesUsed)), durationSeconds);
  } finally { scene.dispose(); engine.dispose(); }
}

describe(`one-shot clip end with notifies, replaying every update of the ten notify-end-steps.json cases (${rw17bSource})`, () => {
  it("fires a last-key notify the stored float32 position reaches though the double sum stays below it (fadd, fstp dword at 0x106baab0)", () => {
    const lastKeyCase = notifyEndCases.find(endCase => endCase.label === "notify on the last key, dt 1/60")!;
    const lastKey = { ...lastKeyCase, notifyTimesUsed: [lastKeyCase.start.last14] };
    withNotifiedOneShot(lastKey, (playback, durationSeconds) => {
      const cursor = createClipCueCursor(() => [{ timeSeconds: lastKeyCase.start.last14 * durationSeconds }]);
      const clock = () => ({ clip: lastKeyCase.clip, mode: "once" as const, elapsedSeconds: playback.elapsedSeconds, notifyElapsedSeconds: playback.notifyElapsedSeconds,
        durationSeconds: playback.durationSeconds, playing: playback.playing, completed: playback.completed });
      playback.play(); cursor.passedCues(clock());
      const deltaSeconds = 0.7492333054542542, step = Math.fround(Math.fround(2) / durationSeconds) * Math.fround(deltaSeconds);
      expect(Math.fround(0.001) + step).toBeLessThan(lastKeyCase.start.last14);
      expect(Math.fround(Math.fround(0.001) + step)).toBe(lastKeyCase.start.last14);
      playback.advance(deltaSeconds, 2);
      expect(playback.completed).toBe(true);
      expect(cursor.passedCues(clock())).toHaveLength(1);
    });
  });

  it("holds the ten cases of Magicshot_MFighter at play rate 2", () => {
    expect(notifyEndCases.map(endCase => endCase.label)).toHaveLength(10);
  });

  it.each(notifyEndCases.map(endCase => [endCase.label, endCase] as const))("%s: a tween 0 play starts at the client's position and every update's float32 position, fired notifies and AnimEnd match it bit for bit", (_label, endCase) => {
    withNotifiedOneShot(endCase, (playback, durationSeconds) => {
      const channelPosition = (seconds: number) => Math.fround(seconds / durationSeconds);
      const cursor = createClipCueCursor(() => endCase.notifyTimesUsed.map(time => ({ timeSeconds: time * durationSeconds })));
      const clock = () => ({ clip: endCase.clip, mode: "once" as const, elapsedSeconds: playback.elapsedSeconds, notifyElapsedSeconds: playback.notifyElapsedSeconds,
        durationSeconds: playback.durationSeconds, playing: playback.playing, completed: playback.completed });
      expect(channelPosition(playback.timeSeconds)).toBe(endCase.start.position);
      playback.play(); cursor.passedCues(clock());
      for (const row of endCase.rows) {
        playback.advance(row.dt, endCase.playRate);
        const fired = cursor.passedCues(clock()).map(passed => channelPosition(passed.cue.timeSeconds));
        const clientNotifies = row.events.filter(event => event.event.startsWith("notify ")).map(event => event.channelPosition);
        expect(fired, `update ${row.update} notifies`).toEqual(clientNotifies);
        const clientAnimEnd = row.events.some(event => event.event === "NotifyAnimEnd");
        expect(playback.completed, `update ${row.update} AnimEnd`).toBe(clientAnimEnd);
        if (clientAnimEnd) {
          expect(channelPosition(playback.timeSeconds), `update ${row.update} AnimEnd position`).toBe(endCase.start.last14);
          break;
        }
        expect(channelPosition(playback.timeSeconds), `update ${row.update} position`).toBe(row.positionAfter);
      }
      expect(playback.completed).toBe(true);
    });
  });
});
