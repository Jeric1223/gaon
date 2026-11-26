import { History } from "lucide-react";
import { activePack, activeWorkspaceView, chatKey, chatStatus, useStore } from "../store";
import { StatusDot } from "./StatusDot";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "./ui/dropdown-menu";

const ago = (t: number) => {
  const m = Math.round((Date.now() - t) / 60_000);
  if (m < 60) return `${Math.max(1, m)}분 전`;
  if (m < 60 * 24) return `${Math.round(m / 60)}시간 전`;
  return `${Math.round(m / 60 / 24)}일 전`;
};

/** 지난 Claude 세션을 골라 새 탭으로 이어 연다. 열 때마다 목록을 다시 받는다. */
function HistoryMenu({ workspaceId }: { workspaceId: string }) {
  const sessions = useStore((s) => s.history[workspaceId]);
  const { loadHistory, resumeSession } = useStore();
  return (
    <DropdownMenu onOpenChange={(open) => open && loadHistory()}>
      <DropdownMenuTrigger asChild>
        <button className="chat-tab-new" aria-label="지난 세션" title="지난 세션 이어 열기">
          <History className="size-3.5" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-80 w-80 overflow-y-auto">
        <DropdownMenuLabel>지난 세션</DropdownMenuLabel>
        {!sessions && <DropdownMenuItem disabled>불러오는 중…</DropdownMenuItem>}
        {sessions?.length === 0 && <DropdownMenuItem disabled>이 폴더의 기록이 없습니다</DropdownMenuItem>}
        {sessions?.map((x) => (
          <DropdownMenuItem key={x.id} onSelect={() => resumeSession(x.id)}>
            <span className="min-w-0 flex-1 truncate">{x.title}</span>
            <span className="shrink-0 text-xs text-muted-foreground">{ago(x.updatedAt)}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** 활성 워크스페이스의 채팅 탭 줄. 마지막 탭은 닫을 수 없다(닫으면 곧바로 다시 열리므로).
 *  팩이 붙어 있으면 구분선 뒤에 팩 탭을 둔다(채팅 위젯만 있는 탭은 채팅 탭과 겹치므로 뺀다). */
export function ChatTabs() {
  const w = useStore(activeWorkspaceView);
  const chats = useStore((s) => s.chats);
  const pack = useStore(activePack);
  const packTab = useStore((s) => (w ? s.packTab[w.id] : undefined));
  const { selectChat, closeChat, newChat, selectPackTab } = useStore();
  if (!w) return null;
  const ids = w.chats.length > 0 ? w.chats : [w.activeChat];
  const packTabs = pack?.tabs.filter((t) => !t.widgets.every((x) => x.type === "chat")) ?? [];
  return (
    <div className="chat-tabs" role="tablist">
      {ids.map((id, i) => {
        const c = chats[chatKey(w.id, id)];
        return (
          <div key={id} className={`chat-tab${!packTab && id === w.activeChat ? " on" : ""}`}>
            <button role="tab" aria-selected={!packTab && id === w.activeChat} onClick={() => selectChat(id)}>
              <StatusDot status={chatStatus(c)} />
              채팅 {i + 1}
            </button>
            {ids.length > 1 && (
              <button className="x" aria-label={`채팅 ${i + 1} 닫기`} onClick={() => closeChat(id)}>
                ×
              </button>
            )}
          </div>
        );
      })}
      <button className="chat-tab-new" aria-label="새 채팅" onClick={newChat}>+</button>
      <HistoryMenu workspaceId={w.id} />
      {packTabs.length > 0 && <span className="chat-tabs-divider" aria-hidden />}
      {packTabs.map((t) => (
        <div key={t.id} className={`chat-tab pack-tab${packTab === t.id ? " on" : ""}`}>
          <button role="tab" aria-selected={packTab === t.id} onClick={() => selectPackTab(t.id)}>{t.title}</button>
        </div>
      ))}
    </div>
  );
}
