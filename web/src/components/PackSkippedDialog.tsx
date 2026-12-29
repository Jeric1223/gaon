import { useStore } from "../store";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog";

/** 팩을 붙이며 덮어쓰지 않고 남긴 파일을 알린다. */
export function PackSkippedDialog() {
  const skipped = useStore((s) => s.packSkipped);
  const dismiss = useStore((s) => s.dismissPackSkipped);
  if (!skipped) return null;
  return (
    <Dialog open onOpenChange={(o) => !o && dismiss()}>
      <DialogContent showCloseButton={false} scrollable>
        <DialogHeader>
          <DialogTitle>이미 있어 덮어쓰지 않았습니다</DialogTitle>
          <DialogDescription>팩 <b>{skipped.packId}</b>는 붙였고, 아래 항목은 지금 있는 것을 그대로 두었습니다.</DialogDescription>
        </DialogHeader>
        <ul>
          {skipped.files.map((f) => <li key={f}><code>{f}</code></li>)}
        </ul>
        <DialogFooter>
          <Button onClick={dismiss}>확인</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
