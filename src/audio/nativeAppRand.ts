import { createRandomStream, deriveStreamSeed } from "../shared/random";

export const nativeAppRandSource = "appRand() is one global Core.dll ?appRand@@YAHXZ stream (import slot 0x11d8dad4): the footstep notify calls it at 0x106be924 "
  + "and GetBootsSound at 0x1062c038 (rea-in/20261130-footstep-fs1-verify/report.md, 20261130-footstep-fs2-verify/verified-fs2.md and integrator/resolve_gate_imports.out), "
  + "and the combat gate at 0x1061f9f7/0x1061fac5 and GetShieldItemSound at 0x1061f5aa (rea-in/20261130-combat-audio-ca1-verify/verified-ca1.md, q1-native/gate.txt, "
  + "q2-native/shield_function.txt), so footsteps and combat draw from one stream. appRand is MSVC rand (state * 214013 + 2531011, (state >> 16) & 0x7fff, matched on 285,206 live "
  + "draws) seeded by rdtsc at startup, so no client stream can be matched and the port keeps a session-seeded stream (rea-deliveries/"
  + "20261231-attack-projectile-rw10, manifest 151e1fa9, q6.json ee72280a)";

export function sessionSeededNativeAppRand(sessionSeed: number): () => number {
  const stream = createRandomStream(deriveStreamSeed(sessionSeed, "native-app-rand", []));
  return () => stream.nextUint32();
}
