// 업무 앱 화면. webview는 DOM에서 옮기면 페이지를 다시 읽으므로 Layout·설정 화면 밖에 한 번 두고,
// 작업 칸의 빈 자리(WebAppsSlot)에 CSS로 겹쳐 놓는다. 숨길 때는 visibility만 바꿔 음악이 이어진다.
import { createElement, useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { ArrowLeft, ArrowRight, BookOpen, Columns2, ExternalLink, GitPullRequest, Globe, Maximize2, MessageCircle, Music, Pencil, RotateCw, SquareKanban, SquareMousePointer, X } from "lucide-react";
import { APPS_PARTITION, isHttps } from "../../../shared/webApps";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { ErrorBoundary } from "./ErrorBoundary";
import { HandoffDialog } from "./HandoffDialog";
import { useHandoff } from "../handoff";
import { cn } from "@/lib/class-names";
import { useStore } from "../store";
import { APPS, appUrl, openInWeb, useWebApps, type AppDef, type AppId } from "../webApps";

/** Electron webview 요소의 쓰는 부분만. */
type WebviewEl = HTMLElement & { src: string; goBack(): void; goForward(): void; reload(): void; canGoBack(): boolean; canGoForward(): boolean; getURL(): string; loadURL(url: string): Promise<void>; getWebContentsId(): number; focus(): void };

const ICONS: Record<AppId, typeof Globe> = { jira: SquareKanban, bitbucket: GitPullRequest, confluence: BookOpen, chat: MessageCircle, music: Music, web: Globe };
const desktop = () => typeof window.gaon?.webview === "boolean";

export function WebAppsRail({ pressedClass }: { pressedClass: string }) {
  const active = useWebApps((s) => s.active);
  const chiefOpen = useStore((s) => s.chiefOpen);
  const toggle = (id: AppId) => {
    const s = useWebApps.getState();
    if (s.active === id && !useStore.getState().chiefOpen) return s.close();
    useStore.getState().showChief(false);
    s.open(id);
  };
  return (
    <>
      {APPS.map((a) => {
        const Icon = ICONS[a.id];
        return (
          <Button key={a.id} variant="muted-field-icon" size="icon-sm" className={pressedClass} tooltip={a.name} aria-label={a.name} aria-pressed={active === a.id && !chiefOpen} onClick={() => toggle(a.id)}>
            <Icon size={16} />
          </Button>
        );
      })}
    </>
  );
}

/** 작업 칸에서 앱 화면이 놓일 자리. 나란히 볼 때는 왼쪽 경계를 끌어 폭을 바꾼다. */
export function WebAppsSlot() {
  const { layout, ratio, setSlot, setRatio, setDragging } = useWebApps();
  const onResize = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const handle = e.currentTarget;
    const main = handle.parentElement!.getBoundingClientRect();
    const move = (ev: globalThis.PointerEvent) => setRatio((main.right - ev.clientX) / main.width);
    // webview 위에서는 이 창이 마우스를 받지 못한다. 끄는 동안 앱 화면이 마우스를 지나치게 한다.
    setDragging(true);
    handle.setPointerCapture(e.pointerId);
    handle.addEventListener("pointermove", move);
    handle.addEventListener(
      "lostpointercapture",
      () => {
        handle.removeEventListener("pointermove", move);
        setDragging(false);
      },
      { once: true },
    );
  };
  return (
    <>
      {layout === "beside" && (
        <div
          className="app-divider"
          role="separator"
          aria-label="앱 화면 폭"
          aria-orientation="vertical"
          aria-valuenow={Math.round(ratio * 100)}
          tabIndex={0}
          onPointerDown={onResize}
          onKeyDown={(e) => {
            const step = e.key === "ArrowLeft" ? 0.05 : e.key === "ArrowRight" ? -0.05 : 0;
            if (!step) return;
            e.preventDefault();
            setRatio(ratio + step);
          }}
        />
      )}
      <div ref={setSlot} className={cn("app-slot", layout)} style={layout === "beside" ? { flexBasis: `${ratio * 100}%` } : undefined} />
    </>
  );
}

export function WebApps() {
  const { active, opened, slot, dragging } = useWebApps();
  const chiefOpen = useStore((s) => s.chiefOpen);
  const [rect, setRect] = useState({ left: 0, top: 0, width: 0, height: 0 });
  useLayoutEffect(() => {
    if (!slot) return;
    // 자리가 없어져도 마지막 크기를 지닌다(숨긴 페이지가 다시 배치되지 않게).
    const read = () => {
      const { left, top, width, height } = slot.getBoundingClientRect();
      setRect({ left, top, width, height });
    };
    read();
    const observer = new ResizeObserver(read);
    observer.observe(slot);
    window.addEventListener("resize", read);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", read);
    };
  }, [slot]);
  useEffect(() => window.gaon?.onAppOpen?.(openInWeb), []);
  // 오른쪽 클릭 메뉴로 맡긴 드래그 글. 어느 앱의 webview인지는 여기서 찾는다.
  useEffect(
    () =>
      window.gaon?.onHandoffSelection?.((guestId, reply) => {
        const el = [...document.querySelectorAll<WebviewEl>(".web-app webview")].find((v) => v.getWebContentsId() === guestId);
        const app = APPS.find((a) => a.id === el?.closest<HTMLElement>(".web-app")?.dataset.app);
        const s = useHandoff.getState();
        if (app && reply.ok && !s.box) s.open(app.id, app.name, guestId, reply.item);
      }),
    [],
  );
  if (!opened.length) return null;
  const visible = !!slot && !!active && !chiefOpen;
  return (
    <>
    <HandoffDialog />
    <div className="web-apps" style={{ ...rect, visibility: visible ? "visible" : "hidden", pointerEvents: dragging ? "none" : undefined }}>
      {opened.map((id) => {
        const app = APPS.find((a) => a.id === id)!;
        return (
          // 안쪽에 visibility: visible을 적으면 바깥이 숨겨도 보인다. 고르지 않은 것만 숨긴다.
          <div key={id} className="web-app" data-app={id} style={id === active ? undefined : { visibility: "hidden" }}>
            <ErrorBoundary name={app.name} className="h-full">
              {desktop() ? <AppView app={app} shown={visible && id === active} /> : <DesktopOnly app={app} />}
            </ErrorBoundary>
          </div>
        );
      })}
    </div>
    </>
  );
}

function CloseButtons() {
  const { layout, setLayout, close } = useWebApps();
  return (
    <>
      <Button variant="ghost" size="icon-sm" tooltip={layout === "full" ? "채팅과 나란히" : "넓게 보기"} aria-label="채팅과 나란히" aria-pressed={layout === "beside"} onClick={() => setLayout(layout === "full" ? "beside" : "full")}>
        {layout === "full" ? <Columns2 size={14} /> : <Maximize2 size={14} />}
      </Button>
      <Button variant="ghost" size="icon-sm" tooltip="닫기 (페이지는 남습니다)" aria-label="앱 화면 닫기" onClick={close}><X size={14} /></Button>
    </>
  );
}

function DesktopOnly({ app }: { app: AppDef }) {
  return (
    <>
      <div className="w-browser-bar">
        <b className="min-w-0 flex-1 truncate text-xs">{app.name}</b>
        <CloseButtons />
      </div>
      <p className="web-pane-note">업무 앱 화면은 데스크톱 앱에서만 됩니다.</p>
    </>
  );
}

function AppView({ app, shown }: { app: AppDef; shown: boolean }) {
  const saved = useWebApps((s) => s.urls[app.id]);
  const request = useWebApps((s) => s.nav[app.id]);
  const go = useWebApps((s) => s.go);
  const target = request?.url ?? saved ?? app.home;
  // src는 처음 것만 건넨다. 그 뒤의 이동은 요소에 직접 한다.
  const [first, setFirst] = useState<{ url: string; n: number }>();
  if (!first && target) setFirst({ url: target, n: request?.n ?? 0 });
  const view = useRef<WebviewEl | null>(null);
  const [nav, setNav] = useState({ url: "", back: false, forward: false });
  const [draft, setDraft] = useState("");
  const [invalid, setInvalid] = useState(false);
  const [editing, setEditing] = useState(false);
  const [failure, setFailure] = useState<{ reason: string; url?: string } | null>(null);

  useEffect(() => {
    if (request && first && request.n !== first.n && view.current) {
      setFailure(null);
      view.current.src = request.url;
    }
  }, [request?.n]);

  // 고르는 중인 webview id. 화면이 가려지거나 닫히면 취소한다.
  const picking = useRef<number | null>(null);
  const [isPicking, setPicking] = useState(false);
  const [notice, setNotice] = useState("");
  const cancelPick = () => {
    if (picking.current !== null) window.gaon?.handoffCancel?.(picking.current);
  };
  useEffect(() => {
    if (!shown) cancelPick();
  }, [shown]);
  // 초점이 앱 창에 있을 때의 Esc. webview 안의 Esc는 메인이 받는다.
  useEffect(() => {
    if (!isPicking) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && cancelPick();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isPicking]);
  const pick = async () => {
    if (picking.current !== null) return cancelPick();
    if (!view.current || !window.gaon?.handoffPick) return;
    const id = view.current.getWebContentsId();
    picking.current = id;
    setPicking(true);
    setNotice("");
    view.current.focus();
    const reply = await window.gaon.handoffPick(id).catch(() => ({ ok: false as const, reason: "요소를 고르지 못했습니다" }));
    picking.current = null;
    setPicking(false);
    if (!reply.ok) return setNotice("reason" in reply ? (reply.reason ?? "") : "");
    useHandoff.getState().open(app.id, app.name, id, reply.item);
  };

  const made = !!first;
  useEffect(() => {
    const el = view.current;
    if (!el) return;
    const sync = () => {
      setFailure(null);
      setNav({ url: el.getURL(), back: el.canGoBack(), forward: el.canGoForward() });
      if (app.id === "web") setDraft(el.getURL());
    };
    const failed = (e: Event) => {
      const { isMainFrame, errorCode, errorDescription, validatedURL } = e as Event & { isMainFrame: boolean; errorCode: number; errorDescription: string; validatedURL: string };
      // -3은 다른 이동이 끼어들어 멈춘 것이다.
      if (isMainFrame && errorCode !== -3) setFailure({ reason: `페이지를 읽지 못했습니다 (${errorDescription || errorCode})`, url: validatedURL });
    };
    const gone = (e: Event) => setFailure({ reason: `페이지 프로세스가 끝났습니다 (${(e as Event & { details: { reason: string } }).details.reason})` });
    el.addEventListener("did-navigate", sync);
    el.addEventListener("did-navigate-in-page", sync);
    el.addEventListener("did-fail-load", failed);
    el.addEventListener("render-process-gone", gone);
    return () => {
      el.removeEventListener("did-navigate", sync);
      el.removeEventListener("did-navigate-in-page", sync);
      el.removeEventListener("did-fail-load", failed);
      el.removeEventListener("render-process-gone", gone);
    };
  }, [made]);

  const retry = () => {
    const url = failure?.url;
    setFailure(null);
    if (url) void view.current?.loadURL(url).catch(() => {});
    else view.current?.reload();
  };
  const submit = () => {
    const url = appUrl(draft);
    setInvalid(!url);
    if (!url) return;
    setEditing(false);
    go(app.id, url);
  };
  const current = nav.url || first?.url || "";
  const asking = !!app.ask && (!first || editing);
  const address = (label: string) => (
    <Input
      className="h-7 min-w-0 flex-1 font-mono text-xs"
      value={draft}
      aria-label={label}
      aria-invalid={invalid || undefined}
      placeholder="https://"
      onChange={(e) => {
        setDraft(e.target.value);
        setInvalid(false);
      }}
    />
  );
  return (
    <>
      <div className="w-browser-bar">
        <Button variant="ghost" size="icon-sm" tooltip="뒤로" aria-label="뒤로" disabled={!nav.back} onClick={() => view.current?.goBack()}><ArrowLeft size={14} /></Button>
        <Button variant="ghost" size="icon-sm" tooltip="앞으로" aria-label="앞으로" disabled={!nav.forward} onClick={() => view.current?.goForward()}><ArrowRight size={14} /></Button>
        <Button variant="ghost" size="icon-sm" tooltip="새로 고침" aria-label="새로 고침" disabled={!first} onClick={() => (failure ? retry() : view.current?.reload())}><RotateCw size={14} /></Button>
        {app.id === "web" ? (
          <form
            className="flex min-w-0 flex-1"
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            {address("주소 (https만)")}
          </form>
        ) : (
          <b className="min-w-0 flex-1 truncate text-xs">{app.name}</b>
        )}
        {app.ask && first && (
          <Button
            variant="ghost"
            size="icon-sm"
            tooltip="주소 바꾸기"
            aria-label="주소 바꾸기"
            aria-pressed={editing}
            onClick={() => {
              setDraft(saved ?? "");
              setInvalid(false);
              setEditing(!editing);
            }}
          >
            <Pencil size={14} />
          </Button>
        )}
        <Button variant="ghost" size="icon-sm" tooltip="기본 브라우저로 열기" aria-label="기본 브라우저로 열기" disabled={!isHttps(current)} onClick={() => window.open(current, "_blank", "noopener")}><ExternalLink size={14} /></Button>
        <Button
          variant={isPicking ? "secondary" : "ghost"}
          size="sm"
          aria-label="AI에게 맡기기"
          aria-pressed={isPicking}
          disabled={!first || !!failure || !window.gaon?.handoffPick}
          onClick={() => void pick()}
        >
          <SquareMousePointer size={14} />
          {isPicking ? "취소 (Esc)" : "AI에게 맡기기"}
        </Button>
        <CloseButtons />
      </div>
      {(isPicking || notice) && <p className="web-pane-note" role="status">{isPicking ? "페이지에서 맡길 요소를 누르세요. Esc로 취소합니다. 글은 드래그한 뒤 오른쪽 클릭으로도 맡길 수 있습니다." : notice}</p>}
      {asking && (
        <form
          className="app-address"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <span>{app.name} 주소</span>
          {address(`${app.name} 주소`)}
          <Button size="sm" type="submit">열기</Button>
          {invalid && <small className="bad" role="alert">https 주소만 열 수 있습니다</small>}
        </form>
      )}
      {app.id === "web" && invalid && <p className="web-pane-note bad" role="alert">https 주소만 열 수 있습니다</p>}
      {app.id === "web" && !first && <p className="web-pane-note">주소 줄에 열 페이지의 주소를 적어 주세요.</p>}
      <div className="app-stage">
        {first && createElement("webview", { ref: view, src: first.url, partition: APPS_PARTITION, allowpopups: "true", "data-shown": shown || undefined })}
        {failure && (
          <div className="app-failure" role="alert">
            <p>{failure.reason}</p>
            <Button size="sm" onClick={retry}>다시 시도</Button>
          </div>
        )}
      </div>
    </>
  );
}
