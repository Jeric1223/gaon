import { Check } from "lucide-react";
import { AppIcon } from "../components/AppIcon";
import { BRAND } from "../../../shared/brand";
import { cn } from "@/lib/class-names";
import { useStore } from "../store";
import { Onboarding } from "./Onboarding";

/** 하니스·워크스페이스가 없을 때의 첫 화면. 마법사 대신 빈 채팅 자리에 한 화면으로 보여준다. */
export function Start() {
  const s = useStore();
  // 지금 몇 번째 단계인지: 에이전트를 고르면 폴더 단계로 넘어간다.
  const steps = [
    { title: "에이전트 고르기", done: !!s.harness },
    { title: "작업할 폴더 열기", done: !!s.workspaceDir },
  ];
  const current = steps.findIndex((x) => !x.done);
  return (
    <div className="start">
      <div className="start-head">
        <AppIcon size={48} className="start-mark" />
        <div>
          <h2>{BRAND.name}</h2>
          <p>Claude Code 위에서 채팅·터미널·Git을 한 화면에 둡니다. 두 단계면 시작합니다.</p>
        </div>
      </div>
      {!s.connected ? (
        <p className="notice">서버에 연결할 수 없습니다. 개발 서버가 출력한 <code>#port=…&amp;token=…</code>이 붙은 주소로 열어 주세요.</p>
      ) : (
        <>
          <ol className="start-steps">
            {steps.map((x, i) => (
              <li key={x.title} className={cn(x.done && "done", i === current && "on")} aria-current={i === current ? "step" : undefined}>
                <span className="num">{x.done ? <Check className="size-3.5" /> : i + 1}</span>
                {x.title}
              </li>
            ))}
          </ol>
          {!s.harness && <Onboarding pack={null} step="harness" />}
          {s.harness && !s.workspaceDir && <Onboarding pack={null} step="workspace" />}
          {s.notice && <p className="notice" role="alert">{s.notice.message}</p>}
        </>
      )}
    </div>
  );
}
