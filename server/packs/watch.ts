import { lstatSync, readdirSync, watch } from "node:fs";
import path from "node:path";

/** macOS는 감시가 실제로 켜지기 전의 변경을 알려 주지 않는다. 그동안 알림이 없었으면 이만큼 뒤에 한 번 대 본다. */
const CATCH_UP_MS = 1000;
/** 한 번의 변경이 약 50ms 간격의 묶음 둘로 오기도 한다. 이보다 짧게 모으면 두 번 부른다. */
const MIN_DEBOUNCE_MS = 100;

/** 폴더 안 파일들의 이름·크기·고친 때. 읽는 사이 사라지는 등 실패하면 빈 글(달라진 것으로 본다). */
function snapshot(dir: string): string {
  try {
    return (readdirSync(dir, { recursive: true }) as string[])
      .sort()
      .map((name) => {
        const s = lstatSync(path.join(dir, name));
        return `${name}:${s.size}:${s.mtimeMs}:${s.ctimeMs}`;
      })
      .join("\n");
  } catch {
    return "";
  }
}

/** 팩 폴더(하위 포함)가 바뀌면 debounceMs 뒤 onChange를 한 번 부른다. 돌려준 함수로 멈춘다. */
export function watchPack(dir: string, onChange: () => void, debounceMs = 300, listen: typeof watch = watch): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let heard = false;
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(onChange, Math.max(debounceMs, MIN_DEBOUNCE_MS));
  };
  // 감시를 걸기 전에 적어 둬야 그 뒤의 변경이 모두 차이로 보인다.
  const before = snapshot(dir);
  const w = listen(dir, { recursive: true }, () => {
    heard = true;
    schedule();
  });
  const catchUp = setTimeout(() => {
    if (!heard && snapshot(dir) !== before) schedule();
  }, CATCH_UP_MS);
  const stop = () => {
    clearTimeout(catchUp);
    clearTimeout(timer);
    w.close();
  };
  // 폴더가 지워지는 등 감시가 끊기면 조용히 멈춘다. 다음 열기 때 다시 감시한다.
  w.on("error", stop);
  return stop;
}
