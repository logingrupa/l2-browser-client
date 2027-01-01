import type { PawnMovementAnimationBranch } from "../scene/world/movement/core/pawnMovementAnimationBranch";
import type { AnimationState } from "../world/worldTypes";

export interface CharacterAnimationDriver {
  readonly playback?: CharacterPlayback;
  setState(state: AnimationState, retrigger?: boolean): AnimationState;
  setMovementAnimationBranch(branch: PawnMovementAnimationBranch): void;
  update(deltaTimeSeconds: number): void;
  dispose(): void;
}

export const motionlessCharacterAnimationDriver: CharacterAnimationDriver = { setState: state => state, setMovementAnimationBranch() {}, update() {},
  dispose() {} };

export interface CharacterPlayback {
  readonly activeClip: string;
  readonly frame: number;
  readonly looping: boolean;
  readonly playing: boolean;
}

export class CharacterAnimator {
  private currentState: AnimationState = "idle";
  private isDisposed = false;

  constructor(private driver: CharacterAnimationDriver) {}

  get state(): AnimationState {
    return this.currentState;
  }

  get playback(): CharacterPlayback | undefined { return this.driver.playback; }

  setState(state: AnimationState, retrigger = false): void {
    if (this.isDisposed || (this.currentState === state && !retrigger)) return;
    this.currentState = this.driver.setState(state, retrigger);
  }

  setMovementAnimationBranch(branch: PawnMovementAnimationBranch): void {
    if (!this.isDisposed) this.driver.setMovementAnimationBranch(branch);
  }

  update(deltaTimeSeconds: number): void {
    if (this.isDisposed) return;
    if (!Number.isFinite(deltaTimeSeconds) || deltaTimeSeconds < 0) {
      throw new RangeError("Animation elapsed time must be finite and non-negative.");
    }
    this.driver.update(deltaTimeSeconds);
  }

  replaceDriver(driver: CharacterAnimationDriver): void {
    if (this.isDisposed) {
      driver.dispose();
      return;
    }
    this.driver.dispose();
    this.driver = driver;
    this.currentState = this.driver.setState(this.currentState);
  }

  dispose(): void {
    if (this.isDisposed) return;
    this.isDisposed = true;
    this.driver.dispose();
  }
}
