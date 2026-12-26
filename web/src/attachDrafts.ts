// 채팅별로 아직 보내지 않은 첨부. 글 초안(promptHistory)처럼 화면이 다시 마운트돼도 남는다.
import type { Attachment } from "./attach";

const NONE: Attachment[] = [];
const drafts = new Map<string, Attachment[]>();

export const attachmentsFor = (key: string) => drafts.get(key) ?? NONE;

export function saveAttachments(key: string, list: Attachment[]) {
  if (list.length) drafts.set(key, list);
  else drafts.delete(key);
}
