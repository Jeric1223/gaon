import { activeWorkspaceView, chatKey, useStore } from "../store";

/** 활성 워크스페이스의 채팅 탭 줄. 마지막 탭은 닫을 수 없다(닫으면 곧바로 다시 열리므로). */
export function ChatTabs() {
  const w = useStore(activeWorkspaceView);
  const chats = useStore((s) => s.chats);
  const { selectChat, closeChat, newChat } = useStore();
  if (!w) return null;
  const ids = w.chats.length > 0 ? w.chats : [w.activeChat];
  return (
    <div className="chat-tabs" role="tablist">
      {ids.map((id, i) => {
        const c = chats[chatKey(w.id, id)];
        const busy = !!c && (c.streaming || c.pendingPermissions.length > 0);
        return (
          <div key={id} className={`chat-tab${id === w.activeChat ? " on" : ""}`}>
            <button role="tab" aria-selected={id === w.activeChat} onClick={() => selectChat(id)}>
              {busy && <span className={`tool-dot ${c.pendingPermissions.length > 0 ? "failed" : "running"}`} />}
              {!busy && c?.unread && <span className="tool-dot unread" aria-label="읽지 않음" />}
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
    </div>
  );
}
