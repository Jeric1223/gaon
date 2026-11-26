import type { ChatImage } from "../../shared/protocol";

export type Attachment =
  | { kind: "image"; name: string; mediaType: string; data: string }
  | { kind: "text"; name: string; text: string };

// Claude API가 받는 이미지 형식과 한 장 크기 한도.
const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
const IMAGE_MAX = 5 * 1024 * 1024;
// 텍스트 파일은 메시지 본문에 그대로 들어가므로 컨텍스트를 크게 먹지 않을 만큼만.
const TEXT_MAX = 200 * 1024;

const base64 = (bytes: Uint8Array) => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

/** 붙일 수 있으면 첨부, 아니면 사용자에게 보여 줄 이유. */
export async function readAttachment(file: File): Promise<Attachment | string> {
  if (file.type.startsWith("image/")) {
    if (!IMAGE_TYPES.has(file.type)) return `${file.name}: PNG·JPEG·GIF·WebP 이미지만 붙일 수 있습니다`;
    if (file.size > IMAGE_MAX) return `${file.name}: 이미지는 5MB까지 붙일 수 있습니다`;
    return { kind: "image", name: file.name, mediaType: file.type, data: base64(new Uint8Array(await file.arrayBuffer())) };
  }
  if (file.size > TEXT_MAX) return `${file.name}: 텍스트 파일은 200KB까지 붙일 수 있습니다`;
  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    if (text.includes("\0")) throw new Error("binary");
    return { kind: "text", name: file.name, text };
  } catch {
    return `${file.name}: 텍스트나 이미지 파일만 붙일 수 있습니다`;
  }
}

/** 텍스트 파일은 본문 끝에 코드 블록으로 붙이고, 이미지는 따로 보낸다. */
export function composeMessage(text: string, attachments: Attachment[]): { text: string; images: ChatImage[] } {
  const blocks = attachments.flatMap((a) => (a.kind === "text" ? [`\`${a.name}\`\n\`\`\`\n${a.text.replace(/\n$/, "")}\n\`\`\``] : []));
  const images = attachments.flatMap((a) => (a.kind === "image" ? [{ data: a.data, mediaType: a.mediaType }] : []));
  return { text: [text, ...blocks].filter(Boolean).join("\n\n"), images };
}
