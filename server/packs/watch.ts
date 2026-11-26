import { watch } from "node:fs";

/** 팩 폴더(하위 포함)가 바뀌면 debounceMs 뒤 onChange를 한 번 부른다. 돌려준 함수로 멈춘다. */
export function watchPack(dir: string, onChange: () => void, debounceMs = 300): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const w = watch(dir, { recursive: true }, () => {
    clearTimeout(timer);
    timer = setTimeout(onChange, debounceMs);
  });
  // 폴더가 지워지는 등 감시가 끊기면 조용히 멈춘다. 다음 열기 때 다시 감시한다.
  w.on("error", () => w.close());
  return () => {
    clearTimeout(timer);
    w.close();
  };
}
