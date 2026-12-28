/** 창이 보낸 Dock 아이콘을 확인한다. 256×256 PNG data URL이면 바이트, null이면 원래 아이콘, 그 밖에는 undefined(무시). */
export function parseDockPng(raw: unknown): Buffer | null | undefined {
  if (raw === null) return null;
  const prefix = "data:image/png;base64,";
  if (typeof raw !== "string" || raw.length > 400_000 || !raw.startsWith(prefix)) return undefined;
  const body = raw.slice(prefix.length);
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(body)) return undefined;
  const png = Buffer.from(body, "base64");
  // PNG 서명 8바이트 뒤 첫 청크 IHDR에 너비(16)와 높이(20)가 있다.
  const isPng = png.length > 33 && png.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) && png.toString("latin1", 12, 16) === "IHDR";
  return isPng && png.readUInt32BE(16) === 256 && png.readUInt32BE(20) === 256 ? png : undefined;
}
