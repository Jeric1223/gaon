import { ArrowUp } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { packNameFrom } from "../packStart";
import { saveDraft } from "../promptHistory";
import { goalQuery, resumeQuery } from "../slash";
import { chatKey, useStore } from "../store";

const EXAMPLES = ["운동 기록", "가계부", "공부 계획", "원룸 월세·공실 관리"];

/** 팩이 없는 워크스페이스의 첫 화면. 한 문장으로 만들 팩을 말하면 빈 팩을 만들고 그 문장을 에이전트에게 보낸다. */
export function PackStart({ onCreated, onSkip }: { onCreated: () => void; onSkip: () => void }) {
  const { packs, createPack, attachPack, workspaces, activeWorkspace } = useStore();
  const [text, setText] = useState("");
  const submit = () => {
    const name = packNameFrom(text);
    if (!name) return;
    // /goal, /resume은 채팅 입력창이 처리한다. 팩을 만들지 말고 적은 글을 들고 채팅으로 간다.
    const w = workspaces.find((x) => x.id === activeWorkspace);
    if (w && (goalQuery(text.trim()) !== null || resumeQuery(text.trim()) !== null)) {
      saveDraft(chatKey(w.id, w.activeChat), text);
      return onSkip();
    }
    createPack(name, text.trim());
    onCreated();
  };
  // 첫 화면 계열(시작·마법사)과 같은 열: 40rem, 위 12vh, 옆 24px.
  return (
    <div className="mx-auto flex w-full max-w-[40rem] flex-col gap-5 px-6 pt-[12vh] pb-6">
      <div className="flex flex-col gap-1.5">
        <h2 className="text-2xl font-semibold tracking-tight">무엇을 관리하고 싶으세요?</h2>
        <p className="text-sm text-muted-foreground">한 문장이면 됩니다. 에이전트가 화면을 만들고, 말로 계속 고칠 수 있습니다.</p>
      </div>
      <form
        className="flex flex-col gap-1 rounded-xl border border-input bg-card p-2 shadow-xs transition-[border-color,box-shadow] focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50"
        onSubmit={(e) => { e.preventDefault(); submit(); }}
      >
        <Textarea
          autoFocus
          rows={3}
          value={text}
          placeholder="예: 내 원룸 3채의 월세 입금이랑 공실을 한눈에 보고 싶어"
          className="min-h-20 resize-none border-0 bg-transparent px-2 py-1.5 shadow-none focus-visible:ring-0 dark:bg-transparent"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); } }}
        />
        <div className="flex items-center justify-between gap-2 pl-2">
          <span className="text-2xs text-muted-foreground">Enter로 만들기 · Shift+Enter 줄바꿈</span>
          <Button type="submit" size="sm" className="bg-gaon text-gaon-foreground hover:bg-gaon/90" disabled={!text.trim()}>
            만들기
            <ArrowUp />
          </Button>
        </div>
      </form>
      <div className="flex flex-wrap gap-1.5" aria-label="예시">
        {EXAMPLES.map((x) => (
          <Button key={x} type="button" variant="outline" size="pill" onClick={() => setText(x)}>{x}</Button>
        ))}
      </div>
      {packs.length > 0 && (
        <div className="flex flex-col gap-2 border-t border-border pt-4">
          <span className="text-xs text-muted-foreground">이미 만들어진 팩으로 시작하기</span>
          <div className="flex flex-wrap gap-1.5">
            {packs.map((p) => (
              <Button key={p.id} variant="secondary" size="sm" tooltip={p.description} onClick={() => attachPack(p.id)}>{p.name}</Button>
            ))}
          </div>
        </div>
      )}
      <Button type="button" variant="outline" size="sm" className="self-start" onClick={onSkip}>채팅으로 돌아가기</Button>
    </div>
  );
}
