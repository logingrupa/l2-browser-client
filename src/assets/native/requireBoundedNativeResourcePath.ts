export function requireBoundedNativeResourcePath(path: string): string {
  if (!/^\/l2\/(?:[A-Za-z0-9_-][A-Za-z0-9._-]*\/)*[A-Za-z0-9_-][A-Za-z0-9._-]*$/.test(path)) {
    throw new Error("Native resource must be a bounded /l2 path.");
  }
  return path;
}
