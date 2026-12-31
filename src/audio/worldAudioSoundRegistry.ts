import { isNonEmptyIdentifier } from "./worldAudioCallValidation";
import { describeAudioFailure } from "./worldAudioStatus";

export class SoundKeyNotHeldError extends Error {
  constructor(key: string) {
    super(`Audio key ${key} has no registration left to release.`);
    this.name = "SoundKeyNotHeldError";
  }
}

interface RegisteredSound {
  bytes: Uint8Array;
  references: number;
  buffer?: AudioBuffer;
  pending?: Promise<void>;
  error?: string;
  released?: boolean;
}

export class WorldAudioSoundRegistry {
  private readonly sounds = new Map<string, RegisteredSound>();
  private readonly decodeQueue: (() => void)[] = [];
  private activeDecodes = 0;

  constructor(
    private readonly maxConcurrentDecodes: number,
    private readonly isMixerDisposed: () => boolean,
    private readonly keyHasActiveVoice: (key: string) => boolean,
  ) {}

  register(key: string, bytes: Uint8Array, context: AudioContext | undefined): void {
    if (!isNonEmptyIdentifier(key) || !(bytes instanceof Uint8Array) || bytes.byteLength === 0) {
      throw new TypeError("Audio registration requires a nonempty key and bytes.");
    }
    const existing = this.sounds.get(key);
    if (existing) {
      if (bytes.length !== existing.bytes.length || bytes.some((value, index) => value !== existing.bytes[index])) {
        throw new Error(`Audio key already identifies different bytes: ${key}`);
      }
      existing.references += 1;
      return;
    }
    const sound: RegisteredSound = { bytes: new Uint8Array(bytes), references: 1 };
    this.sounds.set(key, sound);
    if (context && context.state !== "closed") void this.decode(sound, context);
  }

  release(key: string): void {
    const sound = this.sounds.get(key);
    if (!sound || sound.references === 0) throw new SoundKeyNotHeldError(key);
    sound.references -= 1;
    this.freeSoundWhenUnheld(key);
  }

  isRegistered(key: string): boolean { return (this.sounds.get(key)?.references ?? 0) > 0; }
  isDecoded(key: string): boolean { return Boolean(this.sounds.get(key)?.buffer); }
  decodedDurationSeconds(key: string): number | null { return this.heldSound(key)?.buffer?.duration ?? null; }
  decodeError(key: string): string | null { return this.sounds.get(key)?.error ?? null; }

  heldSound(key: string): RegisteredSound | undefined {
    const sound = this.sounds.get(key);
    return sound && sound.references > 0 ? sound : undefined;
  }

  freeSoundWhenUnheld(key: string): void {
    const sound = this.sounds.get(key);
    if (!sound || sound.references > 0 || this.keyHasActiveVoice(key)) return;
    sound.released = true;
    this.sounds.delete(key);
  }

  prepare(key: string, context: AudioContext | undefined): Promise<boolean> {
    const sound = this.heldSound(key);
    if (!sound || this.isMixerDisposed()) return Promise.resolve(false);
    if (sound.buffer) return Promise.resolve(true);
    if (!context || context.state === "closed") return Promise.resolve(false);
    return this.decode(sound, context, true).then(() => Boolean(sound.buffer));
  }

  decodeEverySound(context: AudioContext): Promise<void>[] {
    return [...this.sounds.values()].map(sound => this.decode(sound, context));
  }

  get registeredCount(): number { return [...this.sounds.values()].filter(sound => sound.references > 0).length; }
  get decodedCount(): number { return [...this.sounds.values()].filter(sound => sound.buffer).length; }
  get decodingCount(): number { return [...this.sounds.values()].filter(sound => sound.pending).length; }
  get queuedDecodeCount(): number { return this.decodeQueue.length; }

  decodeErrors(): Record<string, string> {
    return Object.fromEntries([...this.sounds.entries()].flatMap(([key, sound]) => sound.error ? [[key, sound.error]] : []));
  }

  dispose(): void {
    this.sounds.clear();
    this.decodeQueue.length = 0;
  }

  private acquireDecodeSlot(priority: boolean): Promise<void> {
    if (this.activeDecodes < this.maxConcurrentDecodes) { this.activeDecodes++; return Promise.resolve(); }
    return new Promise<void>(resolve => {
      const start = () => { this.activeDecodes++; resolve(); };
      if (priority) this.decodeQueue.unshift(start); else this.decodeQueue.push(start);
    });
  }

  private releaseDecodeSlot(): void {
    this.activeDecodes = Math.max(0, this.activeDecodes - 1);
    const next = this.decodeQueue.shift();
    if (next && !this.isMixerDisposed()) next();
  }

  private decode(sound: RegisteredSound, context: AudioContext, priority = false): Promise<void> {
    if (this.isMixerDisposed() || sound.buffer) return Promise.resolve();
    if (sound.pending) return sound.pending;
    delete sound.error;
    let holding = false;
    const pending = this.acquireDecodeSlot(priority).then(() => {
      holding = true;
      if (this.isMixerDisposed() || sound.released) return undefined;
      return context.decodeAudioData(new Uint8Array(sound.bytes).buffer);
    }).then(buffer => {
      if (this.isMixerDisposed() || !buffer) return;
      if (!Number.isFinite(buffer.duration) || buffer.duration <= 0) throw new Error("Decoded audio has no finite positive duration.");
      sound.buffer = buffer;
    }).catch(reason => {
      if (!this.isMixerDisposed()) sound.error = describeAudioFailure(reason);
    }).finally(() => {
      if (sound.pending === pending) delete sound.pending;
      if (holding) this.releaseDecodeSlot();
    });
    sound.pending = pending;
    return pending;
  }
}
