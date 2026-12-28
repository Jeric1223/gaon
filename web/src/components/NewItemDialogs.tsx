import { useEffect, useState } from "react";
import { markdownName } from "../addMenu";
import { useShellUi } from "../shellUi";
import { useStore } from "../store";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog";
import { Input } from "./ui/input";

/** "새 브라우저 탭"(주소·포트)과 "새 Markdown"(파일 이름) 창. + 메뉴와 단축키가 연다. */
export function NewItemDialogs() {
  const item = useShellUi((s) => s.newItem);
  const setItem = useShellUi((s) => s.setNewItem);
  const openWeb = useStore((s) => s.openWeb);
  const createFile = useStore((s) => s.createFile);
  const created = useStore((s) => s.fileCreate);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  const markdown = item === "markdown";

  useEffect(() => {
    setText("");
    setError("");
    setSent(false);
  }, [item]);
  useEffect(() => {
    if (!sent || !created) return;
    if (created.error) setError(created.error);
    else setItem(null);
    setSent(false);
  }, [created]);

  return (
    <Dialog open={!!item} onOpenChange={(o) => !o && setItem(null)}>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{markdown ? "새 Markdown" : "새 브라우저 탭"}</DialogTitle>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            setError("");
            if (markdown) {
              setSent(true);
              createFile(markdownName(text));
            } else if (openWeb(text)) setItem(null);
            else setError("이 컴퓨터의 개발 서버(localhost) 주소나 포트만 열 수 있습니다");
          }}
        >
          <Input autoFocus aria-label={markdown ? "파일 이름" : "주소나 포트"} placeholder={markdown ? "예: notes.md (워크스페이스 폴더 기준)" : "예: 3000 또는 localhost:5173/docs"} value={text} onChange={(e) => setText(e.target.value)} />
          {markdown && <p className="text-xs text-muted-foreground">워크스페이스 폴더에 만듭니다. 이미 있으면 덮어쓰지 않고 그 파일을 엽니다.</p>}
          {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="ghost" size="sm" onClick={() => setItem(null)}>취소</Button>
            <Button type="submit" size="sm" disabled={!text.trim()}>{markdown ? "만들기" : "열기"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
