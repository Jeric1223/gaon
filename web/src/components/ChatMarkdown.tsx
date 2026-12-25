import { useState } from "react";
import { parseBlocks, parseInline } from "../markdown";
import { MermaidDiagram } from "./viewers";

function Inline({ text }: { text: string }) {
  return (
    <>
      {parseInline(text).map((n, i) =>
        n.k === "code" ? <code key={i} className="md-code">{n.text}</code>
        : n.k === "bold" ? <b key={i}>{n.text}</b>
        : n.k === "link" ? <a key={i} href={n.href} target="_blank" rel="noreferrer noopener">{n.text}</a>
        : n.text,
      )}
    </>
  );
}

function CodeBlock({ lang, text }: { lang: string; text: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    navigator.clipboard?.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    }, () => {});
  };
  return (
    <div className="md-codeblock">
      <div className="md-codehead">
        <small>{lang || "text"}</small>
        <button className="secondary" onClick={copy}>{copied ? "복사됨" : "복사"}</button>
      </div>
      <pre>{text}</pre>
    </div>
  );
}

/** ```mermaid 블록: 다이어그램으로 그리고, 코드로도 볼 수 있다. */
function MermaidBlock({ text }: { text: string }) {
  const [code, setCode] = useState(false);
  return (
    <div className="md-codeblock">
      <div className="md-codehead">
        <small>mermaid</small>
        <button className="secondary" onClick={() => setCode(!code)}>{code ? "다이어그램" : "코드"}</button>
      </div>
      {code ? <pre>{text}</pre> : <div className="md-mermaid"><MermaidDiagram source={text} /></div>}
    </div>
  );
}

/** 어시스턴트 메시지용. React가 텍스트를 이스케이프하므로 HTML 주입이 없다. */
export function ChatMarkdown({ text }: { text: string }) {
  return (
    <div className="md">
      {parseBlocks(text).map((b, i) => {
        if (b.t === "code" && b.lang === "mermaid") return <MermaidBlock key={i} text={b.text} />;
        if (b.t === "code") return <CodeBlock key={i} lang={b.lang} text={b.text} />;
        if (b.t === "heading") return <div key={i} className={`md-h md-h${Math.min(b.level, 3)}`}><Inline text={b.text} /></div>;
        if (b.t === "ul" || b.t === "ol") {
          const List = b.t;
          return <List key={i}>{b.items.map((x, j) => <li key={j}><Inline text={x} /></li>)}</List>;
        }
        if (b.t === "table") {
          return (
            <div key={i} className="md-table" tabIndex={0} role="region" aria-label="표">
              <table>
                <thead>
                  <tr>{b.head.map((x, j) => <th key={j} scope="col" style={{ textAlign: b.align[j] ?? undefined }}><Inline text={x} /></th>)}</tr>
                </thead>
                <tbody>
                  {b.rows.map((r, k) => <tr key={k}>{r.map((x, j) => <td key={j} style={{ textAlign: b.align[j] ?? undefined }}><Inline text={x} /></td>)}</tr>)}
                </tbody>
              </table>
            </div>
          );
        }
        if (b.t === "quote") return <blockquote key={i}><Inline text={b.text} /></blockquote>;
        if (b.t === "p") return <p key={i}><Inline text={b.text} /></p>;
        return null;
      })}
    </div>
  );
}
