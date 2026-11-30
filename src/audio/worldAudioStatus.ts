export const describeAudioFailure = (reason: unknown): string => reason instanceof Error ? reason.message : String(reason);

export class WorldAudioStatus {
  private playedCount = 0;
  private droppedCount = 0;
  private lastDropReasonText: string | null = null;
  private errorText: string | null = null;

  get played(): number { return this.playedCount; }
  get dropped(): number { return this.droppedCount; }
  get lastDropReason(): string | null { return this.lastDropReasonText; }
  get error(): string | null { return this.errorText; }

  recordDrop(reason: string): null { this.droppedCount++; this.lastDropReasonText = reason; return null; }

  recordPlayed(): void { this.playedCount++; }

  recordError(reason: unknown): void { this.errorText = describeAudioFailure(reason); }

  recordFirstError(reason: unknown): void { this.errorText ??= describeAudioFailure(reason); }

  clearError(): void { this.errorText = null; }
}
