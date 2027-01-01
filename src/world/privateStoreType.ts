import type { PrivateStoreType } from "./worldTypes";

const privateStoreTypes: ReadonlySet<unknown> = new Set<PrivateStoreType>([0, 1, 2, 3, 4, 5, 6, 7, 8]);

export const privateStoreTypeServedSource = "rea-deliveries/20261231-wait-movement-rw16 (manifest 1f836275) RW16-1 q1.json 21044deb, Engine.dll 4dd2f63c: "
  + "the private store type is the packet byte the UserInfo reader 0x104342f0 (0x04) and the CharInfo reader 0x104366f0 (0x03) read into User +0x2b0 "
  + "(0x10434371, 0x10436778). UserInfo: the second c of the ccc in the first format string 0x1088ae38 (dddddSddddQ...ddddSdddddcccddh, character 128 "
  + "counted from 0), after the mount type. CharInfo: the seventh c, the last before the closing h of 0x10852190 (dddddSddd...dddSdddddccccccch, "
  + "character 78 counted from 0). The readers compare the int16 against 0, 1, 3, 5, 7 and 8; 2, 4 and 6 change nothing. ObserverStart 0xdf "
  + "(reader 0x10418f20, ddddd) and ObserverEnd 0xe0 (reader 0x10419050, ddd) do not touch the action";

export function isPrivateStoreType(value: unknown): value is PrivateStoreType {
  return privateStoreTypes.has(value);
}
