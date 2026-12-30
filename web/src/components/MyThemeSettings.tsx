import { useState } from "react";
import { ImagePlus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/class-names";
import { BRAND } from "../../../shared/brand";
import { extractSeeds, type Seed } from "../mytheme/extract";
import { readImage } from "../mytheme/image";
import { addTheme, MAX_NAME, MAX_THEMES, removeTheme, selectTheme, updateTheme, useMyThemes, type MyTheme } from "../mytheme/store";
import { previewColors, similarStatus, STRENGTH_LABEL, STRENGTHS, type Mode, type Strength } from "../mytheme/tokens";

type Draft = { image: string; seeds: Seed[]; pick: number; strength: Strength; name: string };

function Strengths({ value, onChange, label }: { value: Strength; onChange: (v: Strength) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-lg bg-muted p-0.5">
      {STRENGTHS.map((s) => (
        <button
          key={s}
          data-slot="theme-strength"
          role="radio"
          aria-checked={value === s}
          onClick={() => onChange(s)}
          className={cn(
            "h-6 rounded-md px-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring",
            value === s ? "bg-background font-medium text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {STRENGTH_LABEL[s]}
        </button>
      ))}
    </div>
  );
}

function Preview({ draft, mode }: { draft: Draft; mode: Mode }) {
  const c = previewColors(draft.seeds[draft.pick]!, draft.strength, mode);
  return (
    <div data-slot="theme-preview" data-mode={mode} className="min-w-0 flex-1 rounded-lg border border-border p-2" style={{ background: c.frame, color: c.foreground }}>
      <div className="mb-2 flex items-center gap-2 text-xs font-medium">
        <img src={draft.image} alt="" className="size-5 rounded-[5px]" />
        {mode === "light" ? "라이트" : "다크"}
      </div>
      <div className="space-y-2 rounded-md p-3" style={{ background: c.background }}>
        <p className="text-sm">본문은 이렇게 보입니다.</p>
        <p className="text-xs" style={{ color: c.muted }}>보조 설명 글자</p>
        <p className="rounded-md px-2 py-1 text-xs" style={{ background: c.secondary }}>
          <span style={{ color: c.gaon }}>강조 링크</span>
        </p>
        <span className="inline-block rounded-md px-3 py-1 text-xs font-medium" style={{ background: c.gaon, color: c.onGaon }}>버튼</span>
      </div>
    </div>
  );
}

function Saved({ theme, active, onError }: { theme: MyTheme; active: boolean; onError: (m: string | null) => void }) {
  const [name, setName] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);
  return (
    <li data-slot="theme-saved" className="flex flex-wrap items-center gap-2 py-2">
      <img src={theme.image} alt="" className="size-8 rounded-lg" />
      {name === null ? (
        <span className="min-w-0 grow truncate text-sm font-medium">{theme.name}</span>
      ) : (
        <form
          className="flex min-w-0 grow gap-1"
          onSubmit={(e) => {
            e.preventDefault();
            const failed = updateTheme(theme.id, { name });
            onError(failed);
            if (!failed) setName(null);
          }}
        >
          <Input autoFocus aria-label="테마 이름" value={name} maxLength={MAX_NAME} onChange={(e) => setName(e.target.value)} className="h-7" />
          <Button size="xs" type="submit">저장</Button>
        </form>
      )}
      <Strengths label={`${theme.name} 물드는 정도`} value={theme.strength} onChange={(strength) => onError(updateTheme(theme.id, { strength }))} />
      {active ? <Badge>사용 중</Badge> : <Button size="xs" variant="outline" onClick={() => onError(selectTheme(theme.id))}>사용</Button>}
      <Button size="xs" variant="ghost" onClick={() => setName(name === null ? theme.name : null)}>{name === null ? "이름 바꾸기" : "그만"}</Button>
      <Button size="xs" variant="ghost" onBlur={() => setRemoving(false)} onClick={() => (removing ? onError(removeTheme(theme.id)) : setRemoving(true))}>
        {removing ? "정말 삭제" : "삭제"}
      </Button>
    </li>
  );
}

/** 설정 > 화면의 "내 테마". 이미지 하나로 아이콘과 강조색을 바꾼다. */
export function MyThemeSettings() {
  const { themes, active } = useMyThemes();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const full = themes.length >= MAX_THEMES;

  const open = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setDraft(null);
    try {
      const { png, pixels } = await readImage(file);
      const seeds = extractSeeds(pixels);
      if (!seeds.length) throw new Error("이미지에 보이는 픽셀이 없습니다.");
      setDraft({ image: png, seeds, pick: 0, strength: "normal", name: file.name.replace(/\.[^.]+$/, "").slice(0, MAX_NAME) });
    } catch (e) {
      setError(e instanceof Error ? e.message : "이미지를 읽지 못했습니다.");
    }
  };

  const apply = () => {
    if (!draft) return;
    // 배경 그라데이션에 쓸 두 번째 색. 고르지 않은 대표색 중 가장 많이 쓰인 것.
    const second = draft.seeds.find((s, i) => i !== draft.pick && s.c > 0);
    const failed = addTheme({ name: draft.name, image: draft.image, seed: draft.seeds[draft.pick]!, strength: draft.strength, ...(second ? { hue2: second.h } : {}) });
    setError(failed);
    if (!failed) setDraft(null);
  };

  const status = draft ? similarStatus(draft.seeds[draft.pick]!) : [];

  return (
    <div className="space-y-3 py-3">
      <p className="text-xs text-muted-foreground">
        아이콘으로 쓸 이미지를 넣으면 그 색으로 화면을 물들입니다. 이미지는 이 컴퓨터에만 저장됩니다. 실행 중인 Dock 아이콘도 바뀌며, 앱을 끄면 Dock에는 원래 아이콘이 보입니다.
      </p>
      <label
        data-slot="theme-drop"
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          void open(e.dataTransfer.files[0]);
        }}
        className={cn(
          "flex cursor-pointer flex-col items-center gap-1 rounded-lg border border-dashed border-input p-4 text-center text-sm focus-within:ring-2 focus-within:ring-ring",
          over && "border-(--gaon) bg-accent",
        )}
      >
        <ImagePlus className="size-4 text-muted-foreground" aria-hidden />
        이미지를 끌어다 놓거나 눌러서 고르기
        <span className="text-xs text-muted-foreground">PNG·JPG·WebP, 5MB까지</span>
        <input
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="sr-only"
          onChange={(e) => {
            void open(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
      </label>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}

      {draft && (
        <div data-slot="theme-draft" className="space-y-3 rounded-lg border border-border p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div role="radiogroup" aria-label="대표색" className="flex gap-2">
              {draft.seeds.map((seed, i) => (
                <button
                  key={i}
                  data-slot="theme-swatch"
                  role="radio"
                  aria-checked={draft.pick === i}
                  aria-label={seed.c === 0 ? "무채색" : `대표색 ${i + 1}`}
                  onClick={() => setDraft({ ...draft, pick: i })}
                  className={cn("size-7 rounded-full border border-border outline-none focus-visible:ring-2 focus-visible:ring-ring", draft.pick === i && "ring-2 ring-foreground ring-offset-2 ring-offset-background")}
                  style={{ background: previewColors(seed, draft.strength, "light").gaon }}
                />
              ))}
            </div>
            <Strengths label="물드는 정도" value={draft.strength} onChange={(strength) => setDraft({ ...draft, strength })} />
          </div>
          <div className="flex flex-wrap gap-2">
            <Preview draft={draft} mode="light" />
            <Preview draft={draft} mode="dark" />
          </div>
          {status.length > 0 && <p data-slot="theme-status-warning" className="text-xs text-muted-foreground">이 색은 {status.join("·")} 상태색과 비슷해 헷갈릴 수 있습니다.</p>}
          {full && <p className="text-xs text-muted-foreground">테마는 {MAX_THEMES}개까지 저장합니다. 하나를 지우면 적용할 수 있습니다.</p>}
          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              apply();
            }}
          >
            <Input aria-label="새 테마 이름" placeholder="테마 이름" value={draft.name} maxLength={MAX_NAME} onChange={(e) => setDraft({ ...draft, name: e.target.value })} className="h-8 min-w-0 flex-1" />
            <Button size="sm" type="submit" disabled={full}>적용</Button>
            <Button size="sm" variant="ghost" type="button" onClick={() => { setDraft(null); setError(null); }}>취소</Button>
          </form>
        </div>
      )}

      <ul className="divide-y divide-border">
        <li data-slot="theme-default" className="flex items-center gap-2 py-2">
          <span className="min-w-0 grow text-sm font-medium">{BRAND.name} 기본</span>
          {active === null ? <Badge>사용 중</Badge> : <Button size="xs" variant="outline" onClick={() => setError(selectTheme(null))}>기본으로 되돌리기</Button>}
        </li>
        {themes.map((t) => <Saved key={t.id} theme={t} active={active === t.id} onError={setError} />)}
      </ul>
    </div>
  );
}
