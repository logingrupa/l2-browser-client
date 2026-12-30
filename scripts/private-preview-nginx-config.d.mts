export declare const devServerPort: number;
export declare function slash(value: string): string;

export interface PrivatePreviewNginxConfigInputs {
  key: string;
  pidFile: string;
  directory: string;
  nginxExecutable: string;
  cookieName: string;
  hostname: string;
  port: number;
}

export declare function buildPrivatePreviewNginxConfig(inputs: PrivatePreviewNginxConfigInputs): string;
