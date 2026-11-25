import { sunLightEffect } from "./staticMeshHardwareLightImportance";

export interface StationarySunGateReceiver {
  readonly unlitCheck: boolean;
  readonly culledSunlight: boolean;
}

export function stationaryReceiverSunTarget(receiver: StationarySunGateReceiver): boolean {
  return !receiver.unlitCheck || !receiver.culledSunlight;
}

export function stationaryReceiverCacheTarget(lightEffect: number, receiver: StationarySunGateReceiver): boolean {
  return lightEffect !== sunLightEffect || stationaryReceiverSunTarget(receiver);
}
