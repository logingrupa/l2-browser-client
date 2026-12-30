export interface MeasurementServedFile {
  filePath: string;
  receiptPath: string;
}

export declare function measurementServedFile(pathname: string, buildDirectory: string, nativeStoreDirectory: string): Promise<MeasurementServedFile>;
