// 긴 대화처럼 보이는 가짜 기록. 표·코드 블록·긴 글·목록이 번갈아 나온다. 실행마다 같은 내용이다.
import type { TranscriptItem } from "../../shared/protocol";

const SENTENCE = "요청하신 부분을 살펴보니 상태를 갱신할 때마다 화면 전체를 다시 계산하고 있어서, `store.ts`의 흐름을 먼저 확인한 뒤 **필요한 곳만** 고치는 것이 좋겠습니다. ";

/** 어시스턴트 답 하나. i에 따라 네 가지 모양이 번갈아 나온다. */
export function reply(i: number): string {
  switch (i % 4) {
    case 0:
      return `결과 ${i}입니다.\n\n| 파일 | 줄 수 | 상태 | 비고 |\n| --- | ---: | --- | --- |\n${Array.from({ length: 6 }, (_, r) => `| src/module${r}.ts | ${100 + i + r} | 통과 | \`fn${r}\` 확인 |`).join("\n")}\n\n${SENTENCE}`;
    case 1:
      return `다음처럼 바꿉니다.\n\n\`\`\`ts\n${Array.from({ length: 24 }, (_, l) => `export const value${l} = compute(${i}, ${l}); // 값 ${l}을 만든다`).join("\n")}\n\`\`\`\n\n${SENTENCE}`;
    case 2:
      return `## 분석 ${i}\n\n${SENTENCE.repeat(5)}\n\n${SENTENCE.repeat(4)}`;
    default:
      return `확인한 것 ${i}:\n\n- ${SENTENCE}\n- 테스트 \`bun test\`를 돌렸습니다.\n- 자세한 내용은 [문서](https://example.com/${i})에 있습니다.\n\n> 참고: ${SENTENCE}`;
  }
}

/** 메시지 count개(사용자·어시스턴트가 번갈아). */
export function history(count: number): TranscriptItem[] {
  return Array.from({ length: count }, (_, n): TranscriptItem =>
    n % 2 === 0 ? { type: "user", text: `${n / 2 + 1}번째 요청: 이 부분을 확인하고 고쳐 줘. ${SENTENCE.slice(0, 60)}` } : { type: "text", text: reply((n - 1) / 2) },
  );
}
