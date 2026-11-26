import type { Scene } from "@babylonjs/core/scene";
import { createPresentationClock, type PresentationClock } from "../../shared/presentationClock";
import { createSceneScopedContext } from "../sceneScopedContext";

const sceneLevelClockContexts = createSceneScopedContext<PresentationClock>("scene level clock");
const millisecondsPerSecond = 1000;

export function provideSceneLevelClock(scene: Scene): () => void {
  const levelClock = createPresentationClock();
  const withdraw = sceneLevelClockContexts.provide(scene, levelClock);
  const advance = scene.onBeforeRenderObservable.add(() => levelClock.advance(Math.fround(scene.getEngine().getDeltaTime() / millisecondsPerSecond)));
  return () => {
    withdraw();
    scene.onBeforeRenderObservable.remove(advance);
  };
}

export function sceneLevelClockFor(scene: Scene): PresentationClock | null {
  return sceneLevelClockContexts.contextFor(scene);
}

export function levelInfoTimeSeconds(levelClock: PresentationClock): number {
  return Math.fround(levelClock.levelSeconds);
}
