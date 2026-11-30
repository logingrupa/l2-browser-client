import { setAudioPosition } from "./audioGraphOperations";
import type { WorldAudioInspection, WorldAudioVector } from "./WorldAudioMixer";

type OrientableAudioListener = AudioListener & {
  forwardX?: AudioParam; forwardY?: AudioParam; forwardZ?: AudioParam; upX?: AudioParam; upY?: AudioParam; upZ?: AudioParam;
  setOrientation?: (forwardX: number, forwardY: number, forwardZ: number, upX: number, upY: number, upZ: number) => void;
};

interface ListenerPose { position: WorldAudioVector; forward: WorldAudioVector | null; up: WorldAudioVector }

export class WorldAudioListenerPose {
  private pose: ListenerPose | null = null;

  setPose(position: WorldAudioVector, forward: WorldAudioVector | undefined, up: WorldAudioVector): void {
    this.pose = { position: [...position], forward: forward ? [...forward] : null, up: [...up] };
  }

  applyTo(context: AudioContext | undefined): void {
    const listener = context?.listener as OrientableAudioListener | undefined;
    if (!listener || !this.pose) return;
    try {
      setAudioPosition(listener, this.pose.position);
      const forward = this.pose.forward, up = this.pose.up;
      if (!forward) return;
      if (listener.forwardX && listener.forwardY && listener.forwardZ && listener.upX && listener.upY && listener.upZ) {
        listener.forwardX.value = forward[0]; listener.forwardY.value = forward[1]; listener.forwardZ.value = forward[2];
        listener.upX.value = up[0]; listener.upY.value = up[1]; listener.upZ.value = up[2];
      } else listener.setOrientation?.(forward[0], forward[1], forward[2], up[0], up[1], up[2]);
    } catch {}
  }

  inspection(): WorldAudioInspection["listener"] {
    return this.pose ? { position: this.pose.position, forward: this.pose.forward } : null;
  }
}
