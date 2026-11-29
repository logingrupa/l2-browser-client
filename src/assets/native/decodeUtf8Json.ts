export function decodeUtf8Json(bytes: Uint8Array, invalidJson: () => Error): unknown {
  try { return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); }
  catch { throw invalidJson(); }
}
