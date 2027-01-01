import { describe, expect, it } from "vitest";
import { CharacterAnimator, type CharacterAnimationDriver } from "../../src/animation/CharacterAnimator";
import type { PawnMovementAnimationBranch } from "../../src/scene/world/movement/core/pawnMovementAnimationBranch";
import type { AnimationState } from "../../src/world/worldTypes";

function recordingDriver(keptState: (state: AnimationState) => AnimationState = state => state) {
  const calls: { setState: [AnimationState, boolean | undefined][]; branches: PawnMovementAnimationBranch[]; update: number[]; disposed: number } = {
    setState: [], branches: [], update: [], disposed: 0 };
  const driver: CharacterAnimationDriver = {
    setState(state, retrigger) { calls.setState.push([state, retrigger]); return keptState(state); },
    setMovementAnimationBranch(branch) { calls.branches.push(branch); },
    update(seconds) { calls.update.push(seconds); },
    dispose() { calls.disposed += 1; },
  };
  return { driver, calls };
}

describe("character animator", () => {
  it("forwards only state changes unless the caller retriggers the same state", () => {
    const { driver, calls } = recordingDriver(), animator = new CharacterAnimator(driver);
    animator.setState("idle");
    animator.setState("run"); animator.setState("run");
    animator.setState("run", true);
    expect(calls.setState).toEqual([["run", false], ["run", true]]);
    expect(animator.state).toBe("run");
  });

  it("keeps the state the driver kept, so a request the driver dropped reaches it again without a retrigger", () => {
    let dropsRun = true;
    const { driver, calls } = recordingDriver(state => dropsRun && state === "run" ? "idle" : state), animator = new CharacterAnimator(driver);
    animator.setState("run");
    expect(animator.state).toBe("idle");
    dropsRun = false;
    animator.setState("run");
    expect(calls.setState).toEqual([["run", false], ["run", false]]);
    expect(animator.state).toBe("run");
    const replacement = recordingDriver(() => "idle");
    animator.replaceDriver(replacement.driver);
    expect(animator.state).toBe("idle");
  });

  it("RW13-8 forwards each movement animation branch the pose reads from the velocity to the driver", () => {
    const { driver, calls } = recordingDriver(), animator = new CharacterAnimator(driver);
    animator.setMovementAnimationBranch("falling"); animator.setMovementAnimationBranch("standing");
    expect(calls.branches).toEqual(["falling", "standing"]);
  });

  it("rejects elapsed times that are not finite and non-negative", () => {
    const { driver, calls } = recordingDriver(), animator = new CharacterAnimator(driver);
    expect(() => animator.update(Number.NaN)).toThrow(RangeError);
    expect(() => animator.update(-1)).toThrow(RangeError);
    animator.update(.25);
    expect(calls.update).toEqual([.25]);
  });

  it("disposes the replaced driver and replays the current state on its replacement", () => {
    const first = recordingDriver(), second = recordingDriver(), animator = new CharacterAnimator(first.driver);
    animator.setState("attack");
    animator.replaceDriver(second.driver);
    expect(first.calls.disposed).toBe(1);
    expect(second.calls.setState).toEqual([["attack", undefined]]);
  });

  it("ignores state and time after disposal and disposes a late replacement driver", () => {
    const first = recordingDriver(), late = recordingDriver(), animator = new CharacterAnimator(first.driver);
    animator.dispose(); animator.dispose();
    animator.setState("run"); animator.setMovementAnimationBranch("falling"); animator.update(1);
    animator.replaceDriver(late.driver);
    expect(first.calls).toEqual({ setState: [], branches: [], update: [], disposed: 1 });
    expect(animator.state).toBe("idle");
    expect(late.calls).toEqual({ setState: [], branches: [], update: [], disposed: 1 });
  });
});
