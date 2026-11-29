import { useEffect, useMemo, useRef, useState } from "react";
// 출처: uPlot (MIT, Leon Sorokin) — 위젯이 외부 네트워크 없이 차트를 그리도록 iframe에 인라인한다.
import uplotCss from "uplot/dist/uPlot.min.css?raw";
import uplotJs from "uplot/dist/uPlot.iife.min.js?raw";
import type { Widget } from "../../../shared/pack";
import { activePacks, entryKey, useStore } from "../store";
import { createBridgeHandler } from "./bridge";
import { buildSrcDoc } from "./srcdoc";

type CustomWidget = Extract<Widget, { type: "custom" }>;

function readWorkspace(path: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const prev = useStore.getState().data[path];
    const timer = setTimeout(() => {
      unsub();
      reject(new Error("읽기 시간 초과"));
    }, 10_000);
    const unsub = useStore.subscribe((s) => {
      const e = s.data[path];
      if (!e || e === prev) return;
      clearTimeout(timer);
      unsub();
      if (e.error) reject(new Error(e.error));
      else resolve(e.data);
    });
    useStore.getState().getData(path);
  });
}

export function Custom({ widget, packId, onOpenChat }: { widget: CustomWidget; packId: string; onOpenChat: () => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const entry = useStore((s) => s.entries[entryKey(s.activeWorkspace ?? "", widget.entry, packId)]);
  const getEntry = useStore((s) => s.getEntry);
  // 승인된 팩의 network만 반영된다(승인 전 변경은 store의 팩에 들어오지 않는다).
  const network = useStore((s) => activePacks(s).find((p) => p.id === packId)?.manifest.network);
  const [crash, setCrash] = useState<string | null>(null);
  // 팩이 갱신되면 캐시가 비워지므로(entry가 없어짐) 다시 받는다.
  useEffect(() => {
    if (!entry) getEntry(widget.entry, packId);
  }, [widget.entry, packId, entry]);

  const handle = useMemo(
    () =>
      createBridgeHandler(widget.permissions, {
        read: readWorkspace,
        tool: (name, args) => useStore.getState().readTool(widget.entry, name, args, packId),
        runSkill: async () => {
          throw new Error("skill.run은 아직 연결되지 않았습니다");
        },
        openChat: onOpenChat,
      }, widget.tools),
    [widget.permissions, widget.tools, widget.entry, packId, onOpenChat],
  );

  useEffect(() => {
    // iframe은 origin이 "null"이라 응답은 "*"로 보낸다. 대신 보낸 창이 이 iframe인지 확인한다.
    const onMessage = async (e: MessageEvent) => {
      if (!frame.current || e.source !== frame.current.contentWindow) return;
      if (e.data?.type === "gaon.error") return setCrash(String(e.data.message));
      const reply = await handle(e.data);
      frame.current.contentWindow?.postMessage(reply, "*");
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [handle]);

  const srcDoc = useMemo(() => {
    if (!entry?.html) return "";
    const cs = getComputedStyle(document.body);
    const theme = `<style>:root{--fg:${cs.color};--bg:${cs.backgroundColor};color-scheme:${cs.colorScheme}}body{color:var(--fg);background:var(--bg)}</style>`;
    return buildSrcDoc(entry.html, `${theme}<style>${uplotCss}</style><script>${uplotJs}</script>`, network);
  }, [entry?.html, network]);
  useEffect(() => setCrash(null), [srcDoc]);

  const askFix = () => {
    useStore.getState().fillComposer(`위젯 ${widget.entry}에서 오류가 났습니다. 고쳐 주세요.\n\n${crash}`);
    onOpenChat();
  };

  if (!entry) return <div className="w-state">불러오는 중…</div>;
  if (entry.error) return <div className="w-state w-error">위젯을 읽지 못했습니다: {entry.error}</div>;
  // allow-same-origin을 주지 않는다: 위젯은 쉘의 스토리지·DOM·WS에 접근할 수 없고 브리지만 쓴다.
  return (
    <>
      {crash && (
        <div className="w-state w-error">
          위젯 오류: {crash} <button onClick={askFix}>에이전트에게 고쳐 달라고 하기</button>
        </div>
      )}
      <iframe ref={frame} className="w-custom" sandbox="allow-scripts" srcDoc={srcDoc} title={widget.entry} />
    </>
  );
}
