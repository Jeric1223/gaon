import { useEffect, useRef } from "react";
import { basicSetup } from "codemirror";
import { Annotation, Compartment, EditorState, type Extension, Prec } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { indentWithTab, isolateHistory } from "@codemirror/commands";
import { syntaxHighlighting } from "@codemirror/language";
import { classHighlighter } from "@lezer/highlight";
import { Vim, vim } from "@replit/codemirror-vim";
import { languageFor } from "../codeLanguage";
import { selectedLines } from "../quote";

// Vim의 :w는 전역 명령이라 편집기마다 저장 함수를 따로 찾아 부른다.
const savers = new WeakMap<EditorView, () => void>();
Vim.defineEx("write", "w", (cm: { cm6?: EditorView }) => cm.cm6 && savers.get(cm.cm6)?.());

/** 밖에서 value를 넣은 변경. onChange로 되돌려 보내지 않는다(초안이 생기지 않게). */
const external = Annotation.define<boolean>();

// 색은 styles.css의 .cm-* / .tok-* 가 앱의 라이트·다크 변수로 칠한다.
const theme = EditorView.theme({
  "&": { height: "100%", fontSize: "var(--text-code)", backgroundColor: "var(--background)", color: "var(--foreground)" },
  ".cm-scroller": { fontFamily: "var(--font-mono)", lineHeight: "1.6" },
  ".cm-gutters": { backgroundColor: "var(--background)", color: "var(--muted-foreground)", border: "none" },
  ".cm-activeLine, .cm-activeLineGutter": { backgroundColor: "color-mix(in srgb, var(--foreground) 5%, transparent)" },
  "&.cm-focused": { outline: "none" },
  ".cm-cursor": { borderLeftColor: "var(--foreground)" },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection": { backgroundColor: "color-mix(in srgb, var(--gaon) 28%, transparent) !important" },
  // 자동완성 목록. CodeMirror 기본색은 밝은 화면용이라 어두운 화면에서 글이 안 보인다.
  ".cm-tooltip": { backgroundColor: "var(--popover)", color: "var(--popover-foreground)", border: "1px solid var(--border)", borderRadius: "var(--r-xs)", overflow: "hidden" },
  ".cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]": { backgroundColor: "var(--accent)", color: "var(--accent-foreground)" },
  ".cm-panels": { backgroundColor: "var(--card)", color: "var(--foreground)", borderColor: "var(--border)" },
});

/** 밖에서 편집기를 다루는 손잡이. */
export interface EditorApi {
  focus(): void;
  head(): number;
  /** ⌘Z 한 번으로 되돌아가는 바꿈 하나. */
  replace(change: { from: number; to: number; insert: string }): void;
}

/**
 * 파일 탭의 편집기(CodeMirror 6). value가 밖에서 바뀌면(다시 읽기·초안 버림) 문서를 그것으로 바꾼다.
 * 한 경로에 하나씩 만들어 쓴다(부모가 key={path}). 되돌리기 기록은 그 안에서만 이어진다.
 */
export function CodeEditor({ path, value, readOnly, vimMode = false, language, onChange, onSave, onQuote, onRun, onSelect, onAsk, api }: { path: string; value: string; readOnly: boolean; vimMode?: boolean; /** 구문 강조·자동완성. 없으면 path로 고른다. */ language?: Extension; onChange: (text: string) => void; onSave: () => void; onQuote?: (q: { from: number; to: number; text: string }) => void; /** ⌘Enter. 있을 때만 받는다. */ onRun?: () => void; /** 선택이나 커서가 바뀌었다. */ onSelect?: (s: { from: number; to: number; head: number }) => void; /** ⌘I. 있을 때만 받는다. */ onAsk?: () => void; api?: { current: EditorApi | null } }) {
  const box = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const editable = useRef(new Compartment());
  const lang = useRef(new Compartment());
  // vim 확장은 다른 키맵보다 앞에 둬야 키를 먼저 받는다. 켜고 끌 수 있게 칸을 따로 둔다.
  const keys = useRef(new Compartment());
  // 편집기는 한 번만 만들므로 최신 콜백은 ref로 읽는다.
  const latest = useRef({ onChange, onSave, onQuote, onRun, onSelect, onAsk });
  latest.current = { onChange, onSave, onQuote, onRun, onSelect, onAsk };

  useEffect(() => {
    const v = new EditorView({
      parent: box.current!,
      state: EditorState.create({
        doc: value,
        extensions: [
          // vim과 CodeMirror의 기본 Mod-i보다 먼저 받는다. 한글 입력 상태도 되게 글자 대신 자리(code)를 본다.
          Prec.highest(EditorView.domEventHandlers({
            keydown(e) {
              if (!latest.current.onAsk || e.code !== "KeyI" || !e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return false;
              e.preventDefault();
              latest.current.onAsk();
              return true;
            },
          })),
          keys.current.of(vimMode ? vim({ status: true }) : []),
          keymap.of([
            { key: "Mod-s", preventDefault: true, run: () => (latest.current.onSave(), true) },
            // ⌘L: 고른 줄(없으면 커서 줄)을 채팅 입력창에 넣는다.
            { key: "Mod-l", preventDefault: true, run: (v) => (latest.current.onQuote?.(selectedLines(v.state)), true) },
            // 선택을 다시 넣으면 떠 있던 자동완성 목록이 닫힌다.
            { key: "Mod-Enter", run: (v) => !!latest.current.onRun && (v.dispatch({ selection: v.state.selection }), latest.current.onRun(), true) },
            indentWithTab,
          ]),
          basicSetup,
          syntaxHighlighting(classHighlighter),
          theme,
          lang.current.of([]),
          editable.current.of([EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly)]),
          EditorView.updateListener.of((u) => {
            if (u.docChanged && u.transactions.some((t) => !t.annotation(external))) latest.current.onChange(u.state.doc.toString());
            if (u.docChanged || u.selectionSet) {
              const { from, to, head } = u.state.selection.main;
              latest.current.onSelect?.({ from, to, head });
            }
          }),
        ],
      }),
    });
    view.current = v;
    if (api)
      api.current = {
        focus: () => v.focus(),
        head: () => v.state.selection.main.head,
        replace: (change) => v.dispatch({ changes: change, selection: { anchor: change.from + change.insert.length }, annotations: isolateHistory.of("full"), scrollIntoView: true }),
      };
    savers.set(v, () => latest.current.onSave());
    if (!readOnly) v.focus();
    return () => {
      v.destroy();
      if (api) api.current = null;
      view.current = null;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    const set = (support: Extension) => alive && view.current?.dispatch({ effects: lang.current.reconfigure(support) });
    if (language) set(language);
    else void languageFor(path)?.load().then(set);
    return () => void (alive = false);
  }, [language]);

  useEffect(() => {
    const v = view.current;
    if (!v || v.state.doc.toString() === value) return;
    v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: value }, annotations: external.of(true) });
  }, [value]);

  useEffect(() => {
    view.current?.dispatch({ effects: keys.current.reconfigure(vimMode ? vim({ status: true }) : []) });
  }, [vimMode]);

  useEffect(() => {
    view.current?.dispatch({ effects: editable.current.reconfigure([EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly)]) });
  }, [readOnly]);

  return <div ref={box} className="code-editor" aria-label={`${path} 편집기`} />;
}
