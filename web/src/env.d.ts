declare module "*.css";
declare module "*?raw" {
  const text: string;
  export default text;
}

interface GaonBridge {
  /** Electron 데스크톱 앱이면 true. browser 위젯(webview)은 여기서만 열린다. */
  webview?: true;
  pickFolder(): Promise<string | null>;
  /** 크롬 즐겨찾기(읽기 전용). */
  chromeBookmarks?(): Promise<import("../../shared/bookmarks").BookmarkProfile[]>;
  inspectPick?(id: number, options?: { file?: boolean }): Promise<import("../../shared/inspect").PickReply>;
  inspectCancel?(id: number): void;
  handoffPick?(id: number): Promise<import("../../shared/handoff").HandoffReply>;
  handoffWiden?(id: number): Promise<import("../../shared/handoff").HandoffReply>;
  handoffCancel?(id: number): void;
  onHandoffSelection?(listener: (id: number, reply: import("../../shared/handoff").HandoffReply) => void): () => void;
  /** 업무 앱 화면이 새 창으로 열려던 https 주소. 돌려받은 함수로 그만 듣는다. */
  onAppOpen?(listener: (url: string) => void): () => void;
  /** 확대·축소를 눌렀을 때. 초점이 있는 터미널·채팅을 바꿨으면 true(아니면 앱 전체가 바뀐다). */
  onZoom?(handler: (dir: "in" | "out" | "reset") => boolean): void;
  onPageLog?(listener: (id: number, counts: import("../../shared/pageLog").PageLogCounts) => void): () => void;
  readPageLog?(id: number): Promise<import("../../shared/pageLog").PageLog | null>;
  /** 독 배지 숫자, 응답 중인 채팅 수와 진행 중인 목표 수(잠자기 방지, 목표가 있으면 창을 닫아도 숨기기만 한다), 저장하지 않은 편집 수(닫기 전에 묻는다). */
  /** 로그 폴더를 연다. 실패 이유를 돌려주고, 열었으면 "". */
  openLogs?(): Promise<string>;
  /** 실행 중인 Dock 아이콘을 바꾼다. null이면 원래 아이콘. */
  setDockIcon?(png: string | null): void;
  /** 숨기거나 최소화한 창을 다시 띄운다. */
  showWindow?(): void;
  /** 메뉴 막대에 보여 줄 채팅들. */
  setTray?(items: import("../../shared/tray").TrayItem[]): void;
  /** 메뉴 막대에서 채팅을 고르면 부른다. 돌려받은 함수로 그만 듣는다. */
  onReveal?(f: (to: { workspaceId: string; chatId: string }) => void): () => void;
  /** goals는 이 창이 아는 목표만이라 데스크톱은 쓰지 않는다(서버가 센 수를 쓴다). */
  setStatus(s: { badge: number; responding: number; goals: number; drafts: number }): void;
}

interface Window {
  gaon?: GaonBridge;
}
