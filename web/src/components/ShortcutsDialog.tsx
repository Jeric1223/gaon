import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "./ui/dialog";

// 실제 바인딩은 panes/shortcuts.ts·Layout·TerminalPanel·Chat 입력창에 흩어져 있다. 바꾸면 여기도 고친다.
const GROUPS: { title: string; rows: [keys: string, what: string][] }[] = [
  {
    title: "이동",
    rows: [
      ["⌘K", "명령 팔레트 (지난 대화 내용도 찾기)"],
      ["⌘P", "파일 찾기"],
      ["⌘J", "다음으로 볼 채팅 (승인 대기 → 새 답)"],
      ["⇧⌘J", "답할 것(권한 요청·질문·목표의 질문) 모아 보기"],
      ["⌃Tab", "최근 탭 전환 (⌃를 누른 채 Tab, 떼면 이동)"],
      ["⇧⌘O", "worktree로 이동"],
      ["⌘1–9", "워크스페이스 전환"],
      ["⌘,", "설정"],
      ["⌘/", "이 도움말"],
    ],
  },
  {
    title: "칸·탭",
    rows: [
      ["⌘T", "새 채팅"],
      ["⇧⌘T", "방금 닫은 채팅 다시 열기"],
      ["⌥⌘T", "새 터미널 탭 (일반 셸)"],
      ["⇧⌘B", "새 브라우저 탭"],
      ["⌥⌘N", "새 Markdown"],
      ["⌘D", "오른쪽으로 나누기"],
      ["⇧⌘D", "아래로 나누기"],
      ["⌘W", "탭 닫기"],
      ["⌘+ · ⌘- · ⌘0", "초점이 있는 터미널·채팅만 확대·축소·기본 (그 밖에는 앱 전체)"],
      ["F2", "채팅 이름 바꾸기 (사이드바에서, 두 번 눌러도 됨)"],
    ],
  },
  {
    title: "패널",
    rows: [
      ["⌘B", "사이드바 접기·펴기"],
      ["⌃`", "터미널 열기·닫기"],
      ["⌘D · ⇧⌘D · ⌘W", "터미널 안에서 나누기·닫기"],
      ["⌘F", "대화 안에서 찾기 (Enter 위로 · ⇧Enter 아래로)"],
      ["⌘F", "터미널 안에서 찾기"],
      ["⌘S", "파일 탭 저장"],
      ["⌘I", "DB 탭의 SQL 편집기에서 AI에게 SQL 쓰기 (Tab 넣기 · Esc 버리기)"],
      ["⌘L", "고른 코드(파일·diff)·대화의 부분·터미널의 선택(없으면 보이는 화면)을 채팅 입력창에"],
      ["⌘Enter", "Git 패널 커밋 메시지에서 커밋"],
    ],
  },
  {
    title: "입력창",
    rows: [
      ["Enter · ⇧Enter", "보내기 · 줄바꿈"],
      ["Esc Esc", "응답 중단 (입력창·대화에서 1초 안에 두 번)"],
      ["↑ · ↓", "보낸 프롬프트 다시 (첫 줄·끝 줄에서)"],
      ["↑", "대기 중인 메시지 꺼내 고치기 (빈 입력창에서)"],
      ["⇧↑ · ⇧↓", "추론 강도 올리기·내리기 (빈 입력창에서)"],
      ["/", "명령·스킬 목록"],
      ["/goal", "목표 모드 (/goal #12는 이슈로 시작)"],
      ["/resume", "지난 세션 이어하기"],
      ["@", "파일 붙이기"],
      ["#", "DB 테이블 구조 함께 보내기 (AI 조회를 허용한 프로젝트)"],
      ["Tab · Esc", "목록에서 고르기 · 닫기"],
    ],
  },
];

/** ⌘/ 단축키·명령 도움말. 여기저기 흩어진 단축키를 한 장에 모아 보여 준다. */
export function ShortcutsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* 읽기만 하는 창이라 처음 포커스를 닫기 버튼이 아니라 창 자체에 둔다(열자마자 X에 포커스 링이 뜨지 않게). Esc로 닫힌다. */}
      <DialogContent className="sm:max-w-[720px]" scrollable onOpenAutoFocus={(e) => { e.preventDefault(); (e.currentTarget as HTMLElement).focus(); }}>
        <DialogHeader>
          <DialogTitle>단축키·명령</DialogTitle>
          <DialogDescription>버튼에 마우스를 올려도 단축키가 보입니다. 나머지 동작은 ⌘K에서 찾으세요.</DialogDescription>
        </DialogHeader>
        <div className="shortcuts-grid">
          {GROUPS.map((g) => (
            <section key={g.title}>
              <h3>{g.title}</h3>
              <dl>
                {g.rows.map(([keys, what]) => (
                  <div key={keys}>
                    <dt><kbd>{keys}</kbd></dt>
                    <dd>{what}</dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
