import { useEffect, useState } from "react";
import type { DbConfig, DbConnection } from "../../../../shared/protocol";
import type { DbKind } from "../../../../shared/sql";
import { useDb } from "../../db/store";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "../ui/dialog";
import { Input } from "../ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";

const PORT: Record<DbKind, string> = { mysql: "3306", postgres: "5432" };
const SSL: { id: DbConfig["ssl"]; label: string }[] = [
  { id: "off", label: "사용 안 함" },
  { id: "require", label: "암호화만 (인증서 확인 안 함)" },
  { id: "verify", label: "암호화하고 인증서 확인" },
];

/** 접속 추가·수정. 비밀번호는 서버에서 받지 않으므로 저장했는지만 알린다. */
export function ConnectionDialog({ conn, onClose }: { conn?: DbConnection; onClose: (savedId?: string) => void }) {
  const form = useDb((s) => s.form);
  const { submitForm, clearForm } = useDb.getState();
  const [f, setF] = useState(() => ({
    name: conn?.name ?? "", kind: conn?.kind ?? ("mysql" as DbKind), host: conn?.host ?? "localhost", port: String(conn?.port ?? PORT.mysql), user: conn?.user ?? "", database: conn?.database ?? "",
    ssl: conn?.ssl ?? ("off" as DbConfig["ssl"]), caFile: conn?.caFile ?? "", readOnly: conn?.readOnly ?? false,
  }));
  const [password, setPassword] = useState("");
  const busy = form && "busy" in form ? form.busy : undefined;
  const result = form && !("busy" in form) ? form : undefined;
  useEffect(() => (clearForm(), clearForm), []);
  useEffect(() => {
    if (result?.saved) onClose(result.saved);
  }, [result?.saved]);
  // 값을 고치면 앞의 시험 결과는 맞지 않는다.
  const set = (change: Partial<typeof f>) => {
    if (result) clearForm();
    setF((x) => ({ ...x, ...change }));
  };
  const submit = (kind: "save" | "test") => {
    const { caFile, port, ...rest } = f;
    submitForm(kind, { ...rest, port: Number(port), ...(f.ssl === "verify" && caFile.trim() ? { caFile } : {}) }, password, conn?.id);
  };
  const field = (key: "name" | "host" | "port" | "user" | "database" | "caFile", label: string, more: React.ComponentProps<typeof Input> = {}) => (
    <label className="flex min-w-0 flex-col gap-1 text-sm">
      {label}
      <Input aria-label={label} spellCheck={false} autoComplete="off" value={f[key]} onChange={(e) => set({ [key]: e.target.value })} {...more} />
    </label>
  );
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent aria-describedby={undefined}>
        <DialogHeader><DialogTitle>{conn ? "접속 수정" : "새 접속"}</DialogTitle></DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!busy) submit("save");
          }}
        >
          {field("name", "이름", { autoFocus: true, placeholder: "예: 개발 서버" })}
          <div className="flex flex-col gap-1 text-sm">
            DB 종류
            <Select value={f.kind} onValueChange={(v) => set({ kind: v as DbKind, ...(f.port === PORT[f.kind] ? { port: PORT[v as DbKind] } : {}) })}>
              <SelectTrigger aria-label="DB 종류" className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent position="popper">
                <SelectItem value="mysql">MySQL / MariaDB</SelectItem>
                <SelectItem value="postgres">PostgreSQL</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-[1fr_96px] gap-3">
            {field("host", "호스트")}
            {field("port", "포트", { inputMode: "numeric" })}
          </div>
          <div className="grid grid-cols-2 gap-3">
            {field("user", "사용자")}
            <label className="flex min-w-0 flex-col gap-1 text-sm">
              비밀번호
              <Input type="password" aria-label="비밀번호" autoComplete="new-password" placeholder={conn?.hasPassword ? "저장됨 (비우면 그대로)" : ""} value={password} onChange={(e) => (result && clearForm(), setPassword(e.target.value))} />
            </label>
          </div>
          {field("database", f.kind === "mysql" ? "데이터베이스 (선택)" : "데이터베이스")}
          <div className="flex flex-col gap-1 text-sm">
            SSL
            <Select value={f.ssl} onValueChange={(v) => set({ ssl: v as DbConfig["ssl"] })}>
              <SelectTrigger aria-label="SSL" className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent position="popper">{SSL.map((x) => <SelectItem key={x.id} value={x.id}>{x.label}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          {f.ssl === "verify" && field("caFile", "CA 파일 (선택)", { placeholder: "예: /Users/me/certs/ca.pem" })}
          <div className="flex items-center justify-between gap-3 text-sm">
            <span>읽기 전용<small className="block text-xs text-muted-foreground">DB 세션을 읽기 전용으로 열어 쓰기와 구조 변경을 막습니다. 운영 DB는 조회 전용 계정을 함께 쓰는 것이 가장 안전합니다.</small></span>
            <Switch checked={f.readOnly} onCheckedChange={(readOnly) => set({ readOnly })} aria-label="읽기 전용" />
          </div>
          {result?.error && <p className="text-sm break-words whitespace-pre-wrap text-destructive" role="alert">{result.error}</p>}
          {result?.version !== undefined && <p className="text-sm" role="status">연결했습니다. {result.version}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" size="sm" className="mr-auto" disabled={!!busy} onClick={() => submit("test")}>{busy === "test" ? "연결하는 중…" : "연결 테스트"}</Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => onClose()}>취소</Button>
            <Button type="submit" size="sm" disabled={!!busy}>저장</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
