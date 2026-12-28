export const MAX_FILE = 5 * 1024 * 1024;
const TYPES = ["image/png", "image/jpeg", "image/webp"];
const SIZE = 256;

/** 고를 수 없는 파일이면 이유. SVG는 받지 않는다. */
export function fileProblem(f: { type: string; size: number }): string | null {
  if (!TYPES.includes(f.type)) return "PNG·JPG·WebP 이미지만 고를 수 있습니다.";
  if (f.size > MAX_FILE) return "5MB보다 작은 이미지를 골라 주세요.";
  return null;
}

/** 가운데를 정사각형으로 자를 때의 원본 영역. */
export function centerSquare(width: number, height: number) {
  const side = Math.min(width, height);
  return { x: (width - side) / 2, y: (height - side) / 2, side };
}

function canvas() {
  const c = document.createElement("canvas");
  c.width = c.height = SIZE;
  return { c, g: c.getContext("2d", { willReadFrequently: true })! };
}

/** 파일을 256px 정사각 PNG와 그 픽셀로. 밖으로 보내지 않는다. */
export async function readImage(file: File): Promise<{ png: string; pixels: Uint8ClampedArray }> {
  const problem = fileProblem(file);
  if (problem) throw new Error(problem);
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error("이미지를 읽지 못했습니다. 파일이 깨졌거나 형식이 다릅니다.");
  });
  const { c, g } = canvas();
  const s = centerSquare(bitmap.width, bitmap.height);
  g.imageSmoothingQuality = "high";
  g.drawImage(bitmap, s.x, s.y, s.side, s.side, 0, 0, SIZE, SIZE);
  bitmap.close();
  return { png: c.toDataURL("image/png"), pixels: g.getImageData(0, 0, SIZE, SIZE).data };
}

/** Dock은 아이콘을 둥글게 깎아 주지 않으므로 macOS 아이콘처럼 여백을 두고 모서리를 깎는다. */
export async function dockImage(png: string): Promise<string> {
  const img = new Image();
  img.src = png;
  await img.decode();
  const { c, g } = canvas();
  const pad = SIZE * 0.1;
  const side = SIZE - pad * 2;
  g.beginPath();
  g.roundRect(pad, pad, side, side, side * 0.224);
  g.clip();
  g.drawImage(img, pad, pad, side, side);
  return c.toDataURL("image/png");
}
