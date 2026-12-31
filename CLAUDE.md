# 가온(Gaon) 작업 안내

Claude Code 위에서 도는 macOS 에이전트 작업 환경. 쓰는 법·안전 모델은 `README.md`, 기능 상세는 `docs/features.md`, 빌드·패키지는 `docs/development.md`에 있다.

## 구조

- `shared/` 서버·웹 공용 타입(`protocol.ts`, `pack.ts`, `brand.ts`)
- `server/` 127.0.0.1 HTTP+WS 서버. 연결 하나 = `connection.ts`. `harness/`(에이전트 세션), `goal/`, `git/`, `terminal/`
- `web/src/` React 창. 상태는 `store.ts`(zustand), 화면은 `screens/`, `components/`
- `desktop/` Electron 메인(서버를 안에서 띄운다)
- `packs/` 도메인 팩(금융 등)
- `scripts/` 빌드(`build-main.ts`)와 앱 점검(`smoke.ts`, `smoke/`)

## 실행·검사

- `bun install`
- `bun run dev` 서버 7777 + UI 5173. 출력되는 `웹 접속:` URL로 연다
- `bun run desktop` Electron 창
- `bun run typecheck`
- `bun test ./경로/파일.test.ts` 고치는 중에는 관련된 테스트만 돌린다
- `bun run test:fast` 전체 테스트(6개씩 동시에, 1분 안팎). 커밋 전에 한 번 돌린다. 차례로 도는 `bun test`는 몇 분 걸린다
- `bun run smoke` 임시 HOME·가짜 하네스로 화면까지 점검(Chrome 필요, 60초 안)
- `bun run perf` 메시지 2,000개 채팅의 입력·스트리밍 시간 측정(`--profile`로 원인 확인)
- `bun run check:ui [pane outside scroll waiting modes relay rules logs render rewind ship setup squad inspect split guard webpane chief notice phone goal wtmenu addmenu panezoom groupdrag permdefault goaldismiss find reopen wsorder theme dock webapps tools db usermcp skillscope inbox queue toolout runlog board kanban usage]` 오류 화면·스크롤 같은 화면 동작 점검(3개씩 동시에, 실패하면 혼자 한 번 더). 합계에 `재시도로 통과`가 자주 나오는 점검은 원인을 찾는다. 화면을 고치면 그 화면의 이름만 주고 돌린다

터미널(node-pty)은 bun에서 동작하지 않는다. 서버는 node(tsx)·Electron에서만 돌리고,
터미널 테스트는 `server/terminal/pipePty.ts`를 쓴다.

## 작업 규칙

- 시작 전에 README와 고칠 부분의 코드·테스트를 읽는다. 있는 부품·패턴·디자인 토큰을 먼저 쓴다.
- 새 패키지는 꼭 필요할 때만 넣고 이유를 남긴다.
- main이 아닌 가지에서 일한다. 일 하나가 끝날 때마다 테스트를 통과시키고 커밋한다.
  제목은 `feat(범위): 한국어 설명` 형식.
- push·merge·배포·앱 설치는 사용자가 시킬 때만 한다.
- 새 동작마다 테스트를 쓴다. 테스트를 지우거나 느슨하게 고쳐 통과시키지 않는다.
- 범위 밖 문제는 고치지 말고 알린다.

## 지켜야 할 안전 모델

- 금융 팩의 commit 도구는 앱의 승인을 거쳐야만 실행된다.
- 믿지 않는 worktree(직접 고른 가지)의 `.claude` 훅·설정은 읽지 않는다.
- 웹소켓으로 들어온 값은 검증하고 쓴다.
- `server/goal/risk.ts`를 약하게 만들지 않는다. 비서가 판단해도 되는 것은 작업 폴더·임시 폴더 안이 분명한 삭제와 파일에 적기만 하는 SQL뿐이다. 푸시·배포·SQL 실행·클라우드 변경·밖의 삭제는 사람에게 묻고, "늘 허용" 규칙에는 예외를 두지 않는다.

## 사용자 데이터

- git·파일 테스트는 임시 폴더에서 한다.
- 앱 실행 확인은 임시 HOME과 `GAON_DEV_MEMORY_SECRETS=1`로 한다. 띄운 프로세스는 끝낸다.
- 실행 중인 가온 앱과 사용자의 브라우저는 종료하지 않는다.
