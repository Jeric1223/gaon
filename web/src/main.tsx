import { useEffect, useRef, useState } from "react";
import type { SkillDraft } from "../../shared/maker";
import type { PackManifest } from "../../shared/pack";
import { createRoot } from "react-dom/client";
import { ApprovalDialog } from "./components/ApprovalDialog";
import { ChatTabs } from "./components/ChatTabs";
import { PackConfirmDialog } from "./components/PackConfirmDialog";
import { SuggestionCard } from "./components/SuggestionCard";
import { Layout } from "./Layout";
import { pickLayout, saveLayout } from "./layoutSave";
import { Chat } from "./screens/Chat";
import { Onboarding } from "./screens/Onboarding";
import { Start } from "./screens/Start";
import { PackWizard } from "./screens/PackWizard";
import { Settings } from "./screens/Settings";
import { SkillWizard } from "./screens/SkillWizard";
import { activePack, activeSecrets, selectChat, useStore } from "./store";
import { WidgetView } from "./widgets/WidgetView";
import "./styles.css";

function App() {
  const s = useStore();
  useEffect(() => {
    s.connect();
  }, []);

  // 에이전트와 워크스페이스는 항상 먼저, 비밀값은 워크스페이스에 붙은 팩이 요구할 때만.
  const pack = activePack(s);
  const secretNames = activeSecrets(s);
  // "나중에 하기"를 누른 워크스페이스는 이번 실행 동안 비밀값을 다시 묻지 않는다.
  const [skipped, setSkipped] = useState<string[]>([]);
  const needsSecrets = !!pack?.onboarding.includes("secrets") && !skipped.includes(s.activeWorkspace ?? "") && (pack.secrets ?? []).some((n) => !secretNames.includes(n));
  const requested = selectChat(s).requested;
  const ready = !!s.harness && !!s.workspaceDir && s.connected;
  const [wizard, setWizard] = useState<{ kind: "skill"; draft?: SkillDraft } | { kind: "pack"; draft: PackManifest } | null>(null);
  // 고른 팩 탭이 없으면(또는 팩이 바뀌어 사라졌으면) 채팅을 보여 준다.
  const tab = pack?.tabs.find((t) => t.id === s.packTab[s.activeWorkspace ?? ""]);
  const openChatTab = () => s.selectPackTab(null);
  const packError = s.wsPacks[s.activeWorkspace ?? ""]?.error;
  const [settingsOpen, setSettingsOpen] = useState(false);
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
  }, [s.workspaces, s.activeWorkspace]);
  useEffect(() => {
    if (ready && !needsSecrets && !requested) s.openChat();
  }, [ready, needsSecrets, requested, s.activeWorkspace]);

  if (settingsOpen) {
    return (
      <div className="h-screen">
        <Settings onClose={() => setSettingsOpen(false)} />
        <ApprovalDialog />
      </div>
    );
  }

  return (
    <Layout onOpenSettings={() => setSettingsOpen(true)}>
      {!ready ? (
        <Start />
      ) : needsSecrets ? (
        <Onboarding pack={pack} step="secrets" onSkip={() => setSkipped((x) => [...x, s.activeWorkspace!])} />
      ) : wizard?.kind === "skill" ? (
        <SkillWizard initial={wizard.draft} onClose={() => setWizard(null)} />
      ) : wizard?.kind === "pack" ? (
        <PackWizard draft={wizard.draft} onClose={() => setWizard(null)} />
      ) : tab ? (
        <div className="pack-view">
          <ChatTabs />
          <nav className="tabs">
            <button className="secondary" onClick={() => setWizard({ kind: "skill" })}>스킬 만들기</button>
          </nav>
          <SuggestionCard
            onAcceptSkill={() => setWizard({ kind: "skill", draft: s.suggestion?.skill })}
            onAcceptPack={() => setWizard({ kind: "pack", draft: s.suggestion!.pack! })}
          />
          {packError && <div className="notice failed">팩 파일을 읽지 못해 이전 버전을 보여 줍니다: {packError}</div>}
          <div className="widgets">
            {tab.widgets.map((w, i) => <WidgetView key={i} widget={w} onOpenChat={openChatTab} />)}
          </div>
        </div>
      ) : (
        <>
          {/* 팩이 없는 워크스페이스에서도 팩·스킬 제안을 받을 수 있게 채팅 위에도 띄운다. */}
          <SuggestionCard
            onAcceptSkill={() => setWizard({ kind: "skill", draft: s.suggestion?.skill })}
            onAcceptPack={() => setWizard({ kind: "pack", draft: s.suggestion!.pack! })}
          />
          <Chat />
        </>
      )}
      <ApprovalDialog />
      <PackConfirmDialog />
    </Layout>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
