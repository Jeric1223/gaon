// 출처: ruri(MIT, justin06lee) web/src/components/Diff.tsx의 줄 번호 계산(numbersFor)과 줄 구조를 고쳐 씀. 접기 머리는 빼고 Git 패널 안에 맞췄다.
import type { FileDiff } from "../../../shared/protocol";

/** 줄마다 붙일 번호: 지운 줄은 이전 쪽, 나머지는 새 쪽 번호. */
function numbersFor(hunk: FileDiff["hunks"][number]) {
  let oldLine = hunk.oldStart;
  let newLine = hunk.newStart;
  return hunk.lines.map((line) => (line.kind === "del" ? oldLine++ : line.kind === "add" ? newLine++ : (oldLine++, newLine++)));
}

export function DiffView({ diff }: { diff: FileDiff }) {
  return (
    <div className="diff-body">
      {diff.hunks.map((hunk, h) => {
        const nums = numbersFor(hunk);
        return (
          <div className="diff-hunk" key={h}>
            {hunk.lines.map((line, i) => (
              <div className={`diff-line ${line.kind}`} key={i}>
                <span className="diff-n">{nums[i]}</span>
                <span className="diff-sign">{line.kind === "add" ? "+" : line.kind === "del" ? "−" : " "}</span>
                <span className="diff-text">{line.text || " "}</span>
              </div>
            ))}
          </div>
        );
      })}
      {diff.truncated && <div className="diff-more">너무 길어 뒷부분은 생략했습니다</div>}
    </div>
  );
}
