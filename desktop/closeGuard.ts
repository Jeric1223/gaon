import type { MessageBoxOptions } from "electron";

/** 창 닫기를 "숨기기"로 바꿀지. 목표가 도는 동안에만 그런다. 앱 종료(⌘Q)는 숨기지 않는다. */
export const shouldHide = (goals: number, quitting: boolean): boolean => goals > 0 && !quitting;

/** 닫으면 중단되거나 사라지는 것의 개수. */
export interface Unfinished {
  drafts: number;
  responding: number;
  goals: number;
  terminals: number;
}

const REASONS: [keyof Unfinished, string][] = [
  ["drafts", "저장하지 않은 편집"],
  ["responding", "응답 중인 채팅"],
  ["goals", "진행 중인 목표"],
  ["terminals", "실행 중인 터미널"],
];

/** 띄울 확인 창. 종료는 잃을 것이 없으면 null(묻지 않음), 새로고침은 늘 묻는다. */
export function closeWarning(action: "quit" | "reload", u: Unfinished): MessageBoxOptions | null {
  const lines = REASONS.filter(([k]) => u[k] > 0).map(([k, label]) => `• ${label} ${u[k]}개`);
  if (action === "quit" && lines.length === 0) return null;
  const verb = action === "quit" ? "종료" : "새로고침";
  const lost = action === "quit" ? "종료하면 위 작업이 중단되거나 사라집니다." : "진행 중인 응답과 터미널이 모두 종료됩니다.";
  return { type: "warning", buttons: ["취소", verb], defaultId: 0, cancelId: 0, message: `${verb}할까요?`, detail: [...lines, ...(lines.length ? [""] : []), lost].join("\n") };
}

/** BrowserWindow의 close 처리. ⌘Q도 창을 닫으며 여기를 지나므로 창 닫기와 종료를 함께 막는다. */
export function closeHandler(
  win: { hide(): void; show(): void; close(): void },
  app: { state(): Unfinished; quitting(): boolean; cancelQuit(): void; quit(): void; ask(o: MessageBoxOptions): Promise<boolean> },
) {
  let asking = false;
  let confirmed = false;
  return (e: { preventDefault(): void }) => {
    const u = app.state();
    if (shouldHide(u.goals, app.quitting())) {
      e.preventDefault();
      return win.hide();
    }
    const warning = confirmed ? null : closeWarning("quit", u);
    if (!warning) return;
    e.preventDefault();
    if (asking) return;
    asking = true;
    const quitting = app.quitting();
    // 숨긴 창에 붙는 확인 창은 보이지 않는다.
    win.show();
    void app.ask(warning).then((ok) => {
      asking = false;
      if (!ok) return app.cancelQuit();
      confirmed = true;
      if (quitting) app.quit();
      else win.close();
    });
  };
}

/** will-quit 처리. 채팅·MCP·터미널이 끝난 뒤에 끝낸다. 정리가 실패하거나 멈춰도 timeoutMs 뒤에는 끝낸다. */
export function quitAfter(close: () => Promise<unknown>, exit: () => void, timeoutMs = 5000) {
  return (e: { preventDefault(): void }) => {
    e.preventDefault();
    let timer: ReturnType<typeof setTimeout>;
    const late = new Promise<void>((r) => (timer = setTimeout(r, timeoutMs)));
    void Promise.race([close(), late])
      .catch((err) => console.error("종료 정리 실패:", err))
      .then(() => {
        clearTimeout(timer);
        exit();
      });
  };
}
