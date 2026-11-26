import { useEffect, useRef, useState } from "react";
import type { SkillDraft } from "../../shared/maker";
import type { PackManifest } from "../../shared/pack";
import { createRoot } from "react-dom/client";
import { ApprovalDialog } from "./components/ApprovalDialog";
import { SuggestionCard } from "./components/SuggestionCard";
import { Layout } from "./Layout";
import { pickLayout, saveLayout } from "./layoutSave";
import { Chat } from "./screens/Chat";
import { Onboarding } from "./screens/Onboarding";
import { Start } from "./screens/Start";
import { PackWizard } from "./screens/PackWizard";
import { Settings } from "./screens/Settings";
import { SkillWizard } from "./screens/SkillWizard";
import { selectChat, useStore } from "./store";
import { WidgetView } from "./widgets/WidgetView";
import "./styles.css";

function App() {
  const s = useStore();
  useEffect(() => {
    s.connect();
  }, []);

  // 에이전트와 워크스페이스는 항상 먼저, 비밀값은 팩이 요구할 때만.
  const needsSecrets = !!s.pack?.onboarding.includes("secrets") && (s.pack.secrets ?? []).some((n) => !s.secretNames.includes(n));
  const requested = selectChat(s).requested;
  const ready = !!s.harness && !!s.workspaceDir && s.connected;
  const [tabId, setTabId] = useState<string | null>(null);
  const [wizard, setWizard] = useState<{ kind: "skill"; draft?: SkillDraft } | { kind: "pack"; draft: PackManifest } | null>(null);
  const openChatTab = () => {
    const t = s.pack?.tabs.find((x) => x.widgets.some((w) => w.type === "chat"));
    if (t) setTabId(t.id);
  };
  const tab = s.pack?.tabs.find((t) => t.id === tabId) ?? s.pack?.tabs[0];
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
        <Onboarding pack={s.pack} step="secrets" />
      ) : wizard?.kind === "skill" ? (
        <SkillWizard initial={wizard.draft} onClose={() => setWizard(null)} />
      ) : wizard?.kind === "pack" ? (
        <PackWizard draft={wizard.draft} onClose={() => setWizard(null)} />
      ) : s.pack && tab ? (
        <>
          <nav className="tabs">
            {s.pack.tabs.map((t) => (
              <button key={t.id} className={t.id === tab.id ? "on" : "secondary"} onClick={() => setTabId(t.id)}>{t.title}</button>
            ))}
            <button className="secondary" onClick={() => setWizard({ kind: "skill" })}>스킬 만들기</button>
            <button className="secondary" onClick={() => s.selectPack(null)}>팩 나가기</button>
          </nav>
          <SuggestionCard
            onAcceptSkill={() => setWizard({ kind: "skill", draft: s.suggestion?.skill })}
            onAcceptPack={() => setWizard({ kind: "pack", draft: s.suggestion!.pack! })}
          />
          <div className="widgets">
            {tab.widgets.map((w, i) => <WidgetView key={i} widget={w} onOpenChat={openChatTab} />)}
          </div>
        </>
      ) : (
        <Chat />
      )}
      <ApprovalDialog />
    </Layout>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
