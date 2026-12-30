const retiredStaticMode = 'static';
const staticModeRetiredReason = 'Static mode is retired by DEC-OWN-17: the private preview serves the native client only through the dev server, which reads the store from public/l2, and builds never copy it.';

export const staticModeRetiredMessage = `${staticModeRetiredReason} Run pnpm preview:private start.`;
export const retiredStaticOriginMessage = `${staticModeRetiredReason} A static origin started before it still runs; run pnpm preview:private stop, then pnpm preview:private start.`;

export function isRetiredStaticMode(mode) {
  return mode === retiredStaticMode;
}

export function refuseRetiredStaticOrigin(originState) {
  if (isRetiredStaticMode(originState?.mode)) throw Error(retiredStaticOriginMessage);
  return originState;
}
