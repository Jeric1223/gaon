import { BRAND } from "../../../shared/brand";
import { useStore } from "../store";
import { Onboarding } from "./Onboarding";

/** 하니스·워크스페이스가 없을 때의 첫 화면. 마법사 대신 빈 채팅 자리에 한 화면으로 보여준다. */
export function Start() {
  const s = useStore();
  return (
    <div className="start">
      <h2>{BRAND.name}</h2>
      {!s.connected ? (
        <p className="notice">서버에 연결할 수 없습니다. 개발 서버가 출력한 <code>#port=…&amp;token=…</code>이 붙은 주소로 열어 주세요.</p>
      ) : (
        <>
          {!s.harness && <Onboarding pack={null} step="harness" />}
          {s.harness && !s.workspaceDir && <Onboarding pack={s.pack} step="workspace" />}
          {s.notice && <p className="notice" role="alert">{s.notice.message}</p>}
        </>
      )}
    </div>
  );
}
