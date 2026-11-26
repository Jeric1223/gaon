import { useEffect, useMemo, useRef } from "react";
import type { Widget } from "../../../shared/pack";
import { entryKey, useStore } from "../store";
import { createBridgeHandler } from "./bridge";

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

export function Custom({ widget, onOpenChat }: { widget: CustomWidget; onOpenChat: () => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const entry = useStore((s) => s.entries[entryKey(s.activeWorkspace ?? "", widget.entry)]);
  const getEntry = useStore((s) => s.getEntry);
  // 팩이 갱신되면 캐시가 비워지므로(entry가 없어짐) 다시 받는다.
  useEffect(() => {
    if (!entry) getEntry(widget.entry);
  }, [widget.entry, entry]);

  const handle = useMemo(
    () =>
      createBridgeHandler(widget.permissions, {
        read: readWorkspace,
        runSkill: async () => {
          throw new Error("skill.run은 아직 연결되지 않았습니다");
        },
        openChat: onOpenChat,
      }),
    [widget.permissions, onOpenChat],
  );

  useEffect(() => {
    // iframe은 origin이 "null"이라 응답은 "*"로 보낸다. 대신 보낸 창이 이 iframe인지 확인한다.
    const onMessage = async (e: MessageEvent) => {
      if (!frame.current || e.source !== frame.current.contentWindow) return;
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
    return theme + entry.html;
  }, [entry?.html]);

  if (!entry) return <div className="w-state">불러오는 중…</div>;
  if (entry.error) return <div className="w-state w-error">위젯을 읽지 못했습니다: {entry.error}</div>;
  // allow-same-origin을 주지 않는다: 위젯은 쉘의 스토리지·DOM·WS에 접근할 수 없고 브리지만 쓴다.
  return <iframe ref={frame} className="w-custom" sandbox="allow-scripts" srcDoc={srcDoc} title={widget.entry} />;
}
