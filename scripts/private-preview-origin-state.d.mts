export interface PrivatePreviewOriginState {
  pid: number;
  created: string;
  configSha256: string;
  mode?: string;
}

export declare const staticModeRetiredMessage: string;
export declare const retiredStaticOriginMessage: string;
export declare function isRetiredStaticMode(mode: string | undefined): boolean;
export declare function refuseRetiredStaticOrigin<OriginState extends PrivatePreviewOriginState | null>(originState: OriginState): OriginState;
