import { useEffect, useRef, useState } from "react";
import type { SkillDraft } from "../../shared/maker";
import type { PackManifest } from "../../shared/pack";
import { createRoot } from "react-dom/client";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { ApprovalDialog } from "./components/ApprovalDialog";
import { PaneArea } from "./components/panes/PaneArea";
import { WebApps } from "./components/WebApps";
import { PackConfirmDialog } from "./components/PackConfirmDialog";
import { PackSkippedDialog } from "./components/PackSkippedDialog";
import { BundleDialog } from "./components/BundleDialog";
import { ToolDialogs } from "./components/ToolDialogs";
import { SuggestionCard } from "./components/SuggestionCard";
import { Layout } from "./Layout";
import { TooltipProvider } from "./components/ui/tooltip";
import { pickLayout, saveLayout } from "./layoutSave";
import { desktopStatus } from "./notify";
import { startMyTheme } from "./mytheme/store";
import { startTheme } from "./theme";
import { trayItems } from "./tray";
import { Onboarding } from "./screens/Onboarding";
import { Start } from "./screens/Start";
import { PackStart } from "./screens/PackStart";
import { PackWizard } from "./screens/PackWizard";
import { Settings } from "./screens/Settings";
import { SkillWizard } from "./screens/SkillWizard";
import { sameTab, type PaneTab } from "./panes/model";
import { usePanes } from "./panes/store";
import { activePacks, secretsOf, selectChat, useStore } from "./store";
// 한글 글꼴 Pretendard(OFL-1.1). 화면에 나온 글자가 속한 woff2 조각만 받는다. styles.css의 --font-sans에서 Geist 다음 순위.
import { bindZoom } from "./zoomTarget";
import "pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css";
import "./styles.css";

function App() {
  const s = useStore();
  useEffect(() => {
    s.connect();
  }, []);

  // 에이전트와 워크스페이스는 항상 먼저, 비밀값은 워크스페이스에 붙은 팩이 요구할 때만.
  const packs = activePacks(s);
  // "나중에 하기"를 누른 워크스페이스는 이번 실행 동안 비밀값을 다시 묻지 않는다.
  const [skipped, setSkipped] = useState<string[]>([]);
  // 비밀값이 모자란 팩 하나(여럿이면 먼저 붙인 것부터).
  const needy = skipped.includes(s.activeWorkspace ?? "") ? undefined : packs.find((p) => p.manifest.onboarding.includes("secrets") && (p.manifest.secrets ?? []).some((n) => !secretsOf(s, p.id).includes(n)));
  const needsSecrets = !!needy;
  const requested = selectChat(s).requested;
  const ready = !!s.harness && !!s.workspaceDir && s.connected;
  const [wizard, setWizard] = useState<{ kind: "skill"; draft?: SkillDraft } | { kind: "pack"; draft: PackManifest } | null>(null);
  // 도구 만들기 화면은 + 메뉴의 "도구 만들기"로만 연다. 저장소를 열면 바로 채팅이다(개발 작업대가 기본).
  const [starting, setStarting] = useState(false);
  const chatSpace = s.workspaces.find((w) => w.id === s.activeWorkspace)?.chat;
  const showPackStart = !chatSpace && starting;
  // 만든 도구의 탭은 팩이 반영되는 대로 채팅 옆 칸에 연다. 옆 칸이 이미 있으면 거기에 더한다.
  useEffect(() => {
    const tool = s.openTool;
    const w = s.workspaces.find((x) => x.id === s.activeWorkspace);
    const layout = w ? usePanes.getState().layouts[w.id] : undefined;
    if (!tool || !w || !layout || tool.workspaceId !== w.id) return;
    if (!packs.some((p) => p.id === tool.packId && p.manifest.tabs.some((t) => t.id === tool.tabId))) return;
    const chat: PaneTab = { kind: "chat", chatId: w.activeChat };
    const tab: PaneTab = { kind: "pack", packId: tool.packId, tabId: tool.tabId };
    const holds = (id: string) => layout.panes[id]!.tabs.some((t) => sameTab(t, chat));
    const side = Object.keys(layout.panes).find((id) => !holds(id));
    if (side) usePanes.getState().reveal(w.id, side, tab);
    else usePanes.getState().showBeside(w.id, chat, tab);
    s.toolOpened();
  }, [s.openTool, packs, s.activeWorkspace]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // 앱 안의 단추가 설정의 한 자리를 열어 달라고 했다.
  const [section, setSection] = useState<"chief" | "agent">();
  useEffect(() => {
    if (!s.settingsRequest) return;
    setSection(s.settingsRequest);
    setSettingsOpen(true);
    s.openSettings(null);
  }, [s.settingsRequest]);
  useEffect(() => {
    if (!settingsOpen) setSection(undefined);
  }, [settingsOpen]);
  // 알림에서 화면을 열면 설정 화면이 가리지 않게 닫는다.
  useEffect(() => setSettingsOpen(false), [s.revealed]);
  // ⌘, 로 설정을 열고 닫는다(macOS 앱 관례).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === ",") {
        e.preventDefault();
        setSettingsOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  // 처음 한 번만 폴더를 묻지 않고 지난번 폴더들(없으면 기본 폴더)을 연다. 이후에 모두 닫으면 사용자가 직접 고른다.
  const autoOpened = useRef(false);
  useEffect(() => {
    if (autoOpened.current || !s.connected || !s.harness || s.workspaces.length > 0) return;
    autoOpened.current = true;
    s.restoreWorkspaces();
  }, [s.connected, s.harness, s.workspaces.length]);
  // 복원을 보낸 뒤부터 저장한다. 그 전에 저장하면 빈 목록이 지난번 기록을 덮는다.
  useEffect(() => {
    if (autoOpened.current) saveLayout(pickLayout(s));
  }, [s.workspaces, s.activeWorkspace, s.chats]);
  useEffect(() => {
    if (ready && !needsSecrets && !requested) s.openChat();
  }, [ready, needsSecrets, requested, s.activeWorkspace]);
  // 데스크톱 앱이면 독 배지(기다리는 채팅과 안 읽은 비서 소식 수), 잠자기 방지(응답 중. 목표는 서버가 센다), 창 닫기 동작(숨기기·확인 창)을 맞춘다.
  const { badge, responding, goals, drafts } = desktopStatus(s);
  useEffect(() => {
    window.gaon?.setStatus({ badge, responding, goals, drafts });
  }, [badge, responding, goals, drafts]);

  // 메뉴 막대. 답 조각마다 다시 그리지 않게 내용이 바뀔 때만 보낸다.
  const tray = window.gaon?.setTray ? JSON.stringify(trayItems(s)) : "";
  useEffect(() => {
    if (tray) window.gaon?.setTray?.(JSON.parse(tray));
  }, [tray]);
  useEffect(() => window.gaon?.onReveal?.((to) => useStore.getState().revealChat(to.workspaceId, to.chatId)), []);

  const onSkill = () => setWizard({ kind: "skill", draft: s.suggestion?.skill });
  const onPack = () => setWizard({ kind: "pack", draft: s.suggestion!.pack! });

  const screen = settingsOpen ? (
    <div className="h-screen">
      <ErrorBoundary name="설정" className="h-full" onClose={() => setSettingsOpen(false)}>
        <Settings initial={section} onClose={() => setSettingsOpen(false)} />
      </ErrorBoundary>
      <ApprovalDialog />
    </div>
  ) : (
    <Layout onOpenSettings={() => setSettingsOpen(true)}>
      {!ready ? (
        <Start />
      ) : needsSecrets ? (
        <Onboarding pack={needy.manifest} packId={needy.id} step="secrets" onSkip={() => setSkipped((x) => [...x, s.activeWorkspace!])} />
      ) : wizard?.kind === "skill" ? (
        <SkillWizard initial={wizard.draft} onClose={() => setWizard(null)} />
      ) : wizard?.kind === "pack" ? (
        <PackWizard draft={wizard.draft} onClose={() => setWizard(null)} />
      ) : showPackStart ? (
        <PackStart
          onCreated={() => setStarting(false)}
          onSkip={() => setStarting(false)}
        />
      ) : (
        <>
          {/* 팩이 없는 워크스페이스에서도 팩·스킬 제안을 받을 수 있게 채팅 위에도 띄운다. 팩 탭 안에서는 그 탭이 직접 보여 준다. */}
          {packs.length === 0 && <SuggestionCard onAcceptSkill={onSkill} onAcceptPack={onPack} />}
          <PaneArea onSkill={onSkill} onPack={onPack} onNewPack={() => setStarting(true)} />
        </>
      )}
      <ApprovalDialog />
      <PackConfirmDialog />
      <PackSkippedDialog />
      <ToolDialogs />
      <BundleDialog />
    </Layout>
  );

  // 업무 앱 화면은 설정에 다녀와도 페이지가 남게 두 화면 밖에 둔다.
  return (
    <>
      {screen}
      <ErrorBoundary name="업무 앱" className="fixed right-3 bottom-9 z-50 rounded-lg bg-background shadow-panel">
        <WebApps />
      </ErrorBoundary>
    </>
  );
}

startTheme();
startMyTheme();
bindZoom();
createRoot(document.getElementById("root")!).render(
  // 위의 어느 경계에도 안 걸린 예외의 마지막 방어선. 흰 화면 대신 다시 열 길을 남긴다.
  <ErrorBoundary name="가온" className="h-screen">
    <TooltipProvider>
      <App />
    </TooltipProvider>
  </ErrorBoundary>,
);
