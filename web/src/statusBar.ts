import { chatKey, type State } from "./store";

export interface StatusItems {
  connected: boolean;
  /** 저장소가 아니거나 일반 채팅이면 없음. */
  branch?: string;
  /** 원격과 앞뒤로 차이 나는 커밋("↑2 ↓1"). 차이가 없으면 없음. */
  sync?: string;
  changed: number;
  /** 보고 있는 채팅이 도는 worktree의 가지. */
  worktree?: string;
  ports: number[];
  stats?: string;
}

// 포트가 없을 때 같은 배열을 돌려줘야 useShallow가 매번 바뀐 값으로 보지 않는다.
const NO_PORTS: number[] = [];

/** 하단 상태 표시줄에 보일 값. 활성 워크스페이스가 폴더일 때만 git·포트를 싣는다. */
export function statusItems(s: State): StatusItems {
  const w = s.workspaces.find((x) => x.id === s.activeWorkspace);
  const folder = w && !w.chat ? w.id : undefined;
  const git = folder ? s.git[folder] : undefined;
  const sync = git && (git.ahead || git.behind) ? [git.ahead && `↑${git.ahead}`, git.behind && `↓${git.behind}`].filter(Boolean).join(" ") : undefined;
  const mem = s.stats && (s.stats.memMb >= 1024 ? `${(s.stats.memMb / 1024).toFixed(1)}GB` : `${s.stats.memMb}MB`);
  return {
    connected: s.connected,
    branch: git?.branch,
    sync,
    changed: git?.files.length ?? 0,
    worktree: w ? s.chats[chatKey(w.id, w.activeChat)]?.worktree?.branch : undefined,
    ports: (folder && s.ports[folder]) || NO_PORTS,
    stats: s.stats ? `CPU ${Math.round(s.stats.cpu)}% · 메모리 ${mem}` : undefined,
  };
}
