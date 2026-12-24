import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import type { ImageDiff } from "../../../shared/protocol";
import { parseDelimited } from "../csv";

// 큰 표를 다 그리면 느려서 앞부분만 보여 준다.
const MAX_ROWS = 2000;

function base64Bytes(data: string): Uint8Array<ArrayBuffer> {
  const bin = atob(data);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** CSV·TSV 표. 첫 행을 머리로 쓴다. */
export function CsvTable({ text, sep }: { text: string; sep: string }) {
  const rows = useMemo(() => parseDelimited(text, sep, MAX_ROWS + 2), [text, sep]);
  if (rows.length === 0) return <p className="git-empty">빈 파일입니다.</p>;
  const [head, ...body] = rows;
  const cut = body.length > MAX_ROWS;
  const cols = Math.max(...rows.map((r) => r.length));
  return (
    <div className="file-csv">
      <table>
        <thead>
          <tr>
            <th aria-label="행 번호" />
            {Array.from({ length: cols }, (_, i) => <th key={i}>{head![i] ?? ""}</th>)}
          </tr>
        </thead>
        <tbody>
          {body.slice(0, MAX_ROWS).map((r, i) => (
            <tr key={i}>
              <td className="file-csv-n">{i + 1}</td>
              {Array.from({ length: cols }, (_, j) => <td key={j}>{r[j] ?? ""}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
      {cut && <p className="file-tab-note">행이 많아 앞 {MAX_ROWS}행만 보여 줍니다. 전체는 편집기로 보세요.</p>}
    </div>
  );
}

/** PDF: Chromium 내장 뷰어로 그린다(blob 주소라 파일이 앱 밖으로 나가지 않는다). */
export function PdfView({ data, path }: { data: string; path: string }) {
  const url = useMemo(() => URL.createObjectURL(new Blob([base64Bytes(data)], { type: "application/pdf" })), [data]);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  return <iframe className="file-pdf" src={url} title={`${path} PDF`} />;
}

/** 이미지: 칸에 맞추기와 원래 크기를 오간다. 투명한 곳은 바둑판으로 보인다. */
export function ImageView({ mediaType, data, path, size }: { mediaType: string; data: string; path: string; size: string }) {
  const [actual, setActual] = useState(false);
  const [dim, setDim] = useState<{ w: number; h: number } | null>(null);
  return (
    <div className="file-image-wrap">
      <div className="file-image-bar">
        <span>{dim ? `${dim.w} × ${dim.h} · ` : ""}{size}</span>
        <Button variant="ghost" size="sm" onClick={() => setActual(!actual)}>{actual ? "칸에 맞추기" : "원래 크기"}</Button>
      </div>
      <div className="file-image">
        <img className={actual ? "actual" : undefined} src={`data:${mediaType};base64,${data}`} alt={path} onLoad={(e) => setDim({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })} />
      </div>
    </div>
  );
}

/** 바뀐 이미지의 앞뒤를 나란히(칸이 좁으면 위아래로) 보여 준다. */
export function ImageCompare({ image, path }: { image: ImageDiff; path: string }) {
  const side = (label: string, data: string | undefined, empty: string) => (
    <figure className="image-compare-side">
      <figcaption>{label}</figcaption>
      {data ? <img src={`data:${image.mediaType};base64,${data}`} alt={`${path} ${label}`} /> : <p className="git-empty">{empty}</p>}
    </figure>
  );
  return (
    <div className="image-compare">
      {side("이전 (HEAD)", image.before, "새 파일")}
      {side("지금", image.after, "지운 파일")}
    </div>
  );
}

let seq = 0;

/**
 * Mermaid 다이어그램. 라이브러리는 처음 쓸 때 불러온다.
 * 채팅(모델이 쓴 글)에서도 그리므로 SVG를 <img>로 넣는다: 이미지 안의 SVG는 스크립트를 돌리지 않고 밖의 자원도 읽지 않는다.
 */
export function MermaidDiagram({ source }: { source: string }) {
  const [out, setOut] = useState<{ src?: string; width?: number; error?: string }>({});
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const { default: mermaid } = await import("mermaid");
        const dark = document.documentElement.dataset.theme === "dark";
        mermaid.initialize({ startOnLoad: false, securityLevel: "strict", theme: dark ? "dark" : "default" });
        const { svg, width } = await mermaid.render(`gaon-mermaid-${++seq}`, source);
        // SVG는 width="100%"로 나와서 그대로 두면 칸 너비만큼 커진다. 그린 크기를 쓰고 칸보다 크면 줄인다.
        if (alive) setOut({ src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`, width });
      } catch (e) {
        if (alive) setOut({ error: e instanceof Error ? e.message : String(e) });
      }
    })();
    return () => {
      alive = false;
    };
  }, [source]);
  if (out.error) return <p className="mermaid-error" role="alert">다이어그램을 그리지 못했습니다: {out.error}</p>;
  if (!out.src) return <p className="git-empty">다이어그램을 그리는 중…</p>;
  return <img className="mermaid-diagram" src={out.src} width={out.width} alt="Mermaid 다이어그램" />;
}
