// 레일의 업무 앱 단추와 "앱 모음". 모음은 올리면 뜨고, 누르거나 고치는 동안에는 남는다.
import { useRef, useState } from "react";
import { Bell, BellOff, BookOpen, EyeOff, GitPullRequest, Globe, LayoutGrid, MessageCircle, Music, Pencil, Pin, PinOff, Plus, SquareKanban, Trash2 } from "lucide-react";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Popover, PopoverAnchor, PopoverContent } from "./ui/popover";
import { allApps, NAME_MAX, useAppList } from "../appList";
import { usePanes } from "../panes/store";
import { activeWorkspaceView, useStore } from "../store";
import { appUrl, useWebApps, type AppDef, type AppId } from "../webApps";

const ICONS: Record<string, typeof Globe> = { jira: SquareKanban, bitbucket: GitPullRequest, confluence: BookOpen, chat: MessageCircle, music: Music, web: Globe };
const CLOSE_MS = 250;
/** 레일의 앱 아이콘을 끌어 순서를 바꾼다. */
const APP_DRAG_TYPE = "application/x-gaon-app";

/** 사이트 아이콘. 아직 모르거나 읽지 못하면 정해진 그림, 추가한 앱은 이름 첫 글자. */
export function WebAppIcon({ app }: { app: AppDef }) {
  const src = useAppList((s) => s.icons[app.id]);
  const [broken, setBroken] = useState("");
  if (src && src !== broken) return <img src={src} alt="" referrerPolicy="no-referrer" className="size-4 rounded-sm" onError={() => setBroken(src)} />;
  const Icon = ICONS[app.id];
  if (Icon) return <Icon size={16} />;
  return <span aria-hidden className="grid size-4 place-items-center text-xs font-semibold">{[...app.name][0]}</span>;
}

const show = (id: AppId) => {
  useStore.getState().showChief(false);
  useWebApps.getState().open(id);
};

export function AppRail({ pressedClass }: { pressedClass: string }) {
  const workspaceId = useStore((s) => activeWorkspaceView(s)?.id);
  const layout = usePanes((s) => (workspaceId ? s.layouts[workspaceId] : undefined));
  // 지금 어느 칸에 보이는 앱.
  const shown = Object.values(layout?.panes ?? {}).map((p) => p.tabs[p.active]).flatMap((t) => (t?.kind === "app" ? [t.appId] : []));
  const chiefOpen = useStore((s) => s.chiefOpen);
  const list = useAppList();
  const apps = allApps(list).filter((a) => !list.hidden.includes(a.id));
  return (
    <>
      {apps.filter((a) => !list.unpinned.includes(a.id)).map((a) => (
        <Button
          key={a.id}
          draggable
          onDragStart={(e) => {
            e.dataTransfer.setData(APP_DRAG_TYPE, a.id);
            e.dataTransfer.effectAllowed = "move";
          }}
          onDragOver={(e) => e.dataTransfer.types.includes(APP_DRAG_TYPE) && e.preventDefault()}
          onDrop={(e) => {
            const id = e.dataTransfer.getData(APP_DRAG_TYPE);
            if (!id) return;
            e.preventDefault();
            list.move(id, a.id);
          }}
          variant="muted-field-icon" size="icon-sm" className={pressedClass} tooltip={a.name} aria-label={a.name} aria-pressed={shown.includes(a.id) && !chiefOpen} onClick={() => show(a.id)}>
          <WebAppIcon app={a} />
        </Button>
      ))}
      <AppMenu className={pressedClass} />
    </>
  );
}

/** 고치는 중인 것. id가 없으면 새 앱. */
type Editing = { id?: AppId };

function AppMenu({ className }: { className: string }) {
  const [open, setOpen] = useState(false);
  const [held, setHeld] = useState(false);
  const [editing, setEditing] = useState<Editing | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const list = useAppList();
  const apps = allApps(list);
  const shown = apps.filter((a) => !list.hidden.includes(a.id));
  const hidden = apps.filter((a) => list.hidden.includes(a.id));
  const close = () => {
    clearTimeout(timer.current);
    setOpen(false);
    setHeld(false);
    setEditing(null);
  };
  const enter = () => {
    clearTimeout(timer.current);
    setOpen(true);
  };
  const leave = () => {
    clearTimeout(timer.current);
    if (!held && !editing) timer.current = setTimeout(() => setOpen(false), CLOSE_MS);
  };
  return (
    <Popover open={open} onOpenChange={(o) => !o && close()}>
      <PopoverAnchor asChild>
        <Button
          variant="muted-field-icon"
          size="icon-sm"
          className={className}
          aria-label="앱 모음"
          aria-expanded={open}
          onPointerEnter={enter}
          onPointerLeave={leave}
          onClick={() => {
            if (held) return close();
            enter();
            setHeld(true);
          }}
        >
          <LayoutGrid size={16} />
        </Button>
      </PopoverAnchor>
      <PopoverContent side="right" align="start" className="app-menu w-72 p-1.5" onPointerEnter={enter} onPointerLeave={leave} onOpenAutoFocus={(e) => e.preventDefault()}>
        {editing ? (
          <AppForm app={apps.find((a) => a.id === editing.id)} done={() => setEditing(null)} />
        ) : (
          <>
            {shown.map((a) => {
              const pinned = !list.unpinned.includes(a.id);
              const alerts = list.preload.includes(a.id);
              return (
                <div key={a.id} className="app-row" data-row={a.id}>
                  <button
                    className="app-row-name"
                    onClick={() => {
                      show(a.id);
                      close();
                    }}
                  >
                    <WebAppIcon app={a} />
                    <span className="truncate">{a.name}</span>
                  </button>
                  {a.id === "chat" && (
                    <Button variant="ghost" size="icon-sm" tooltip={alerts ? "알림 받기 끄기" : "알림 받기 (가온을 켤 때 미리 열기)"} aria-label={`${a.name} 알림 받기`} aria-pressed={alerts} onClick={() => list.togglePreload(a.id)}>
                      {alerts ? <Bell size={13} /> : <BellOff size={13} />}
                    </Button>
                  )}
                  <Button variant="ghost" size="icon-sm" tooltip={pinned ? "레일에서 빼기" : "레일에 고정"} aria-label={`${a.name} 고정`} aria-pressed={pinned} onClick={() => list.togglePin(a.id)}>
                    {pinned ? <Pin size={13} /> : <PinOff size={13} />}
                  </Button>
                  <Button variant="ghost" size="icon-sm" tooltip="수정" aria-label={`${a.name} 수정`} onClick={() => setEditing({ id: a.id })}>
                    <Pencil size={13} />
                  </Button>
                  <Button variant="ghost" size="icon-sm" tooltip="숨기기" aria-label={`${a.name} 숨기기`} onClick={() => list.setHidden(a.id, true)}>
                    <EyeOff size={13} />
                  </Button>
                </div>
              );
            })}
            {hidden.length > 0 && <p className="app-menu-head">숨긴 앱</p>}
            {hidden.map((a) => (
              <div key={a.id} className="app-row" data-row={a.id}>
                <span className="app-row-name text-muted-foreground">
                  <WebAppIcon app={a} />
                  <span className="truncate">{a.name}</span>
                </span>
                <Button variant="ghost" size="sm" aria-label={`${a.name} 다시 보이기`} onClick={() => list.setHidden(a.id, false)}>다시 보이기</Button>
              </div>
            ))}
            <Button variant="ghost" size="sm" className="w-full justify-start" onClick={() => setEditing({})}>
              <Plus size={14} />
              앱 추가
            </Button>
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}

function AppForm({ app, done }: { app?: AppDef; done(): void }) {
  const saved = useWebApps((s) => (app ? s.urls[app.id] : undefined));
  const mine = useAppList((s) => s.custom.find((c) => c.id === app?.id));
  // 정해진 주소가 있는 앱(챗·뮤직·웹)은 이름만 바꾼다.
  const hasUrl = !app || !!mine || !!app.ask;
  const [name, setName] = useState(app?.name ?? "");
  const [url, setUrl] = useState(mine?.url ?? saved ?? "");
  const [error, setError] = useState("");
  const submit = () => {
    const list = useAppList.getState();
    const next = hasUrl && url.trim() ? appUrl(url) : undefined;
    if (next === null || (!app || mine) && !next) return setError("https 주소를 적어 주세요");
    if (!app && !name.trim()) return setError("이름을 적어 주세요");
    if (app) list.edit(app.id, name, next);
    else list.add(name, next!);
    done();
  };
  return (
    <form
      className="flex flex-col gap-2 p-1.5"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <Input className="h-7 text-xs" autoFocus value={name} maxLength={NAME_MAX} aria-label="앱 이름" placeholder="이름" onChange={(e) => setName(e.target.value)} />
      {hasUrl && <Input className="h-7 font-mono text-xs" value={url} aria-label="앱 주소" placeholder="https://" onChange={(e) => setUrl(e.target.value)} />}
      {error && <small className="bad" role="alert">{error}</small>}
      <div className="flex items-center gap-1">
        {mine && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              useAppList.getState().remove(mine.id);
              done();
            }}
          >
            <Trash2 size={13} />
            삭제
          </Button>
        )}
        <Button type="button" variant="ghost" size="sm" className="ml-auto" onClick={done}>취소</Button>
        <Button type="submit" size="sm">저장</Button>
      </div>
    </form>
  );
}
