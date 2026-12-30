import type { CommandInfo, SessionSummary } from "../../../shared/protocol";
import { ago } from "../ago";

const KIND = { gaon: "gaon", harness: "명령", skill: "스킬", custom: "사용자" } as const;

/** 컴포저 위에 뜨는 / 명령 목록. 키보드 이동은 컴포저가 맡고 여기서는 그리기와 클릭만 한다. */
export function SlashMenu({ items, selected, onPick }: { items: CommandInfo[]; selected: number; onPick: (c: CommandInfo) => void }) {
  return (
    <ul className="slash-menu" role="listbox" aria-label="명령">
      {items.map((c, i) => (
        <li
          key={c.name}
          role="option"
          aria-selected={i === selected}
          className={i === selected ? "on" : undefined}
          // 클릭으로 textarea 포커스를 잃지 않게 mousedown에서 고른다.
          onMouseDown={(e) => {
            e.preventDefault();
            onPick(c);
          }}
          ref={(el) => {
            if (i === selected) el?.scrollIntoView?.({ block: "nearest" });
          }}
        >
          <span className="name">/{c.name}</span>
          {c.description && <span className="desc">{c.description}</span>}
          <span className="kind">{KIND[c.kind]}</span>
        </li>
      ))}
    </ul>
  );
}

/** /resume: 이 폴더의 지난 세션 목록. list가 없으면 아직 받는 중. */
export function SessionMenu({ list, selected, onPick }: { list: SessionSummary[] | undefined; selected: number; onPick: (id: string) => void }) {
  return (
    <ul className="slash-menu" role="listbox" aria-label="지난 세션">
      {!list?.length && <li aria-disabled="true">{list ? "이어 갈 지난 세션이 없습니다" : "불러오는 중…"}</li>}
      {list?.map((x, i) => (
        <li
          key={x.id}
          role="option"
          aria-selected={i === selected}
          className={i === selected ? "on" : undefined}
          onMouseDown={(e) => {
            e.preventDefault();
            onPick(x.id);
          }}
          ref={(el) => {
            if (i === selected) el?.scrollIntoView?.({ block: "nearest" });
          }}
        >
          <span className="desc">{x.title}</span>
          <span className="kind">{ago(x.updatedAt)}</span>
        </li>
      ))}
    </ul>
  );
}

/** 컴포저 위에 뜨는 @파일 목록. 모양과 키보드 분담은 SlashMenu와 같다. */
export function FileMenu({ paths, selected, onPick }: { paths: string[]; selected: number; onPick: (path: string) => void }) {
  return (
    <ul className="slash-menu" role="listbox" aria-label="파일">
      {paths.map((p, i) => {
        const cut = p.lastIndexOf("/");
        return (
          <li
            key={p}
            role="option"
            aria-selected={i === selected}
            className={i === selected ? "on" : undefined}
            onMouseDown={(e) => {
              e.preventDefault();
              onPick(p);
            }}
            ref={(el) => {
              if (i === selected) el?.scrollIntoView?.({ block: "nearest" });
            }}
          >
            <span className="name">{p.slice(cut + 1)}</span>
            {cut > 0 && <span className="desc">{p.slice(0, cut)}</span>}
          </li>
        );
      })}
    </ul>
  );
}

/** 컴포저 위에 뜨는 #테이블 목록. 모양과 키보드 분담은 SlashMenu와 같다. */
export function TableMenu({ items, selected, onPick }: { items: { label: string; kind: string }[]; selected: number; onPick: (label: string) => void }) {
  return (
    <ul className="slash-menu" role="listbox" aria-label="테이블">
      {items.map((it, i) => (
        <li
          key={it.label}
          role="option"
          aria-selected={i === selected}
          className={i === selected ? "on" : undefined}
          onMouseDown={(e) => {
            e.preventDefault();
            onPick(it.label);
          }}
          ref={(el) => {
            if (i === selected) el?.scrollIntoView?.({ block: "nearest" });
          }}
        >
          <span className="name">#{it.label}</span>
          <span className="kind">{it.kind}</span>
        </li>
      ))}
    </ul>
  );
}
