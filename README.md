# 가온 (Gaon) — Rock Lee 팩

Claude Code 위에서 도는 에이전트 작업 환경(ADE). 워크스페이스 여러 개, 채팅 탭과 분할 칸, 터미널, git·파일 패널을 기본으로 갖추고, 그 위에 도메인별 **팩**을 얹는다.
첫 번째 팩은 금융(Rock Lee)이다. 개인용으로 시작하며, 설치형 배포는 이후 단계다.

## 주요 기능

- **워크스페이스·채팅**: 폴더별 워크스페이스에서 채팅 탭을 여러 개 연다. 채팅마다 git worktree에서 돌릴 수 있고, 다 쓴 worktree는 사이드바의 “worktree 정리”에서 지운다(가지는 남고, 커밋 안 한 변경이 있으면 지우지 않는다). 앱을 껐다 켜도 열어 둔 폴더와 채팅 탭이 돌아오고, 지난 대화는 세션을 이어 열어 다시 받는다(`web/src/layoutSave.ts`). 사이드바의 “worktree 준비”에 폴더별 준비 명령과 복사할 파일(git이 무시하는 파일만)을 저장하면, worktree 채팅을 열기 전에 복사하고 명령을 돌린다. 앱에서 저장한 것만 실행하며 저장소 안의 설정 파일은 읽지 않고, 직접 고른 가지에서는 명령과 파일을 보여 주고 먼저 묻는다. 폰 요청으로는 실행하지도 승인하지도 못한다(`server/worktreePrepare.ts`).
- **분할 칸·탭**: 칸을 좌우·위아래로 나누고, 탭을 끌어 순서를 바꾸거나 다른 칸으로 옮긴다. 놓을 자리는 파란 선으로 보인다. 칸 배치와 탭 순서도 저장한다. ⌘T 새 채팅, ⌘D·⇧⌘D 칸 나누기, ⌘1~9 워크스페이스 전환, ⌘W 탭 닫기.
- **화면 보며 고치기**: 브라우저 칸에서 "요소 고르기"를 켜고 누르면 선택자·짧은 HTML·주요 스타일·주소를 채팅 입력창에 채운다(데스크톱 앱에서만, 보내는 것은 사용자). 비밀번호 칸의 값·쿠키·저장소는 읽지 않고, 주소의 쿼리·해시 값과 계정 부분은 가린다. 고른 부분의 화면 이미지도 함께 붙인다(Claude 채팅은 첨부, 터미널은 파일 경로). 비밀번호 칸과 iframe은 숨기고 다른 입력 칸의 글자는 점으로 찍으며("글자 보기"로 드러낸 비밀번호까지), 숨길 수 없거나 화면의 글에 주소의 값·토큰이 보이면 이미지를 뺀다. 화면 폭은 칸에 맞춤·390·768·1280px로 바꿔 볼 수 있다(다시 읽지 않고, 넘치면 가로 스크롤). 콘솔 오류·실패한 요청의 수를 보여 주고, 누르면 비밀로 보이는 글을 뺀 내용을 입력창에 채운다.
- **터미널**: node-pty로 로그인 셸(`$SHELL -il`)을 열어 `.zshrc`·프롬프트가 그대로 적용되고, xterm을 WebGL로 그린다. iTerm2 기본 프로필의 글꼴·색(ANSI 16색 포함)을 읽어 입힌다(`server/terminal/itermProfile.ts`). Claude 터미널 탭은 셸을 거치지 않고 `claude`를 바로 띄운다.
- **채팅 ↔ 터미널 전환**: Claude 채팅 탭의 오른쪽 위 `채팅 | 터미널`로 같은 세션을 채팅이나 Claude Code 터미널로 본다. 한쪽을 완전히 끝낸 뒤 다른 쪽을 같은 세션 id로 연다. 터미널 안에서 `/clear`·`/resume`으로 다른 세션으로 옮기면 채팅으로 돌아올 때 따라가지 않는다. 일반 채팅과 Codex 채팅에는 없다. MCP가 있는 팩을 붙인 폴더에서는 터미널의 외부 MCP를 끈다(승인 없이 commit 도구를 부르지 못하게).
- **완료 알림**: 안 보고 있는 채팅의 응답이 끝나면 macOS 알림에 답의 첫 문장들, 고친 파일·명령 수, 걸린 시간을 보여 준다. 받은 답에서 뽑으므로 모델을 더 부르지 않는다. 터미널로 보는 동안에는 알리지 않는다.
- **새 채팅 기본값**: 설정 > 에이전트에서 모델·추론 강도·권한 모드의 기본값을 하네스별로 정한다. 새 채팅과 새 Claude 터미널부터 적용된다. 직접 고른 가지의 worktree 채팅에는 "전체 허용"을 기본으로 켜지 않고, 분업·예약 실행이 여는 채팅에는 기본값을 쓰지 않는다. 분업은 시작을 누를 때 권한 방식(기본은 내가 승인)과 완료 검사 명령을 정하면 모든 하위 목표에 적용한다. 분업이 끝나면 하위 작업마다 "비교"로 바뀐 파일과 내용을 보고, 확인한 작업만 하나씩 현재 가지에 합친다(맥에서만). 자동으로 합치지 않는다. 커밋하지 않은 변경은 먼저 `gaon/<이름>` 가지에 커밋하고, 충돌하거나 훅이 막으면 합치기 전 상태로 되돌린다.
- **오류 로그**: 서버·데스크톱의 처리되지 않은 오류를 `~/.gaon/logs/`에 남긴다(종류·코드 위치만, 메시지·대화·비밀값은 적지 않는다). 파일당 1MB, 최대 7개, 14일. 데스크톱 앱은 설정 > 문제 해결에서 폴더를 연다.
- **git·파일**: 변경 diff 보기·코멘트, 커밋 메시지 제안·커밋, 지금 가지 push(강제 push 없음, main·master는 한 번 더 확인), PR 만들기(초안을 고친 뒤 누름), 덩어리 하나 버리기(확인 뒤, 올린 변경은 건드리지 않음), gh 없음·로그인 전·원격 없음·뒤처진 가지에서 할 일 안내, 실패한 CI 로그·고른 리뷰 코멘트를 입력창에 채우기, 파일 보기·저장, ⌘K 명령 팔레트·⌘P 파일 찾기.
- **목표 모드**(`/goal`): 비서 Claude가 목표를 달성할 때까지 작업 채팅에 다음 지시를 넣는다. 완료 검사 명령을 적으면 그 명령이 통과해야 끝난다. 시작 시각을 정해 예약할 수 있다(앱이 켜져 있어야 한다). 위험한 명령·삭제/배포를 묻는 질문·비용 상한 도달은 비서가 대신 승인하지 않고 사람에게 묻는다(`server/goal/risk.ts`, 막을 것만 적은 목록이라 완전하지 않다).
- **폰 연결**: 설정 > 폰에서 "연결하기"를 누르면 QR이 보이고, 아이폰의 가온 앱(`ios/`)이나 기본 카메라로 찍어 연결한다(링크 복사도 된다). QR은 이 컴퓨터 안에서 만들고, 한 번만 쓸 수 있으며 15분 뒤 만료된다. 기본 카메라로 열면 맥 주소를 보여 주고 확인을 받는다. 같은 화면에서 연결된 폰을 보고 해제하며, 해제하면 열린 접속도 바로 끊는다. 폰 앱은 피드(답이 필요한 요청과 목표의 질문을 모아 그 자리에서 답하기)·채팅(검색, 안 읽음)·사용량·설정 탭으로 되어 있다. 채팅은 마크다운과 접힌 도구 줄로 보이고, 도구 줄을 누르면 입력과 결과를 그때 맥에서 받는다(팩 도구의 결과는 보내지 않는다). 사진·음성·슬래시 명령·대기열을 쓸 수 있고, 새 채팅에서 워크스페이스·에이전트·모델을 고르며, 목표를 일시정지·재개·중단하고 질문에 답한다. 폰에서 온 값은 `server/phone/command.ts`가 모양과 크기를 확인하고, 권한 모드 바꾸기와 목표 시작은 맥에서만 한다. 터미널을 허용한 폰은 워크스페이스 폴더의 셸을 색·커서 이동까지 그대로 쓴다(vim, top, claude). 바뀐 파일과 diff는 설정 > 폰의 연결된 폰 목록에서 “변경 보기 허용”을 켠 폰만 읽기 전용으로 보고(기본은 꺼짐, 켜고 끄면 바로 반영), 지금 git이 바뀌었다고 한 워크스페이스 안의 파일이 아니면 읽지 못한다(`server/phone/changes.ts`). worktree 채팅의 변경은 열려 있는 채팅의 id로만 고르며, 어느 폴더인지는 맥이 정한다. 폰은 메시지마다 번호를 붙이고 맥은 채팅에 넣은 번호를 기억해(`server/phone/sent.ts`, 내용은 적지 않음), 답을 못 받아 다시 보내도 두 번 들어가지 않는다. 끊기면 마지막 내용을 남긴 채 띠로 알리고 저절로 다시 붙으며, 들어가지 못한 메시지는 앱을 껐다 켜도 채팅과 피드에 남아 직접 다시 보내거나 지운다(`ios/Gaon/Outbox.swift`, 저절로 다시 보내지는 않는다). 폰 앱의 색·간격·크기는 `ios/Gaon/Theme.swift` 한 곳에 있고, 다른 파일에 직접 쓰면 `ios/check.sh`가 막는다.
- **팩**: 팩이 위젯 탭과 MCP 도구를 얹는다. 되돌리기 어려운 도구(commit 등급)는 앱의 승인 창을 거쳐야만 실행된다.

## 구조

- `shared/` — 서버·웹 공용 타입(`brand.ts`, `protocol.ts`, `pack.ts`)
- `server/` — 127.0.0.1 HTTP+WS 서버, 게이트웨이 MCP, 승인 큐
- `web/` — React 창
- `packs/` — 팩(금융 등)
- `desktop/` — Electron 메인(서버 임베드, Keychain `safeStorage`로 비밀값 암호화 저장)
- `scripts/` — 메인 번들 스크립트(`build-main.ts`)

## 사용한 패키지

| 패키지 | 버전 | 용도 |
|---|---|---|
| @justin06lee/yagami | ^0.14.0 | Claude Code / Codex / Gemini CLI 구동 라이브러리 |
| @modelcontextprotocol/sdk | ^1.32.2 | 게이트웨이 MCP 서버·클라이언트 |
| react / react-dom | ^19.3.1 | UI |
| zustand | ^5.1.0 | 웹 상태 관리 |
| zod | ^4.6.7 | 팩 스키마 검증 |
| ws | ^8.23.0 | WebSocket 서버 |
| vite / @vitejs/plugin-react | ^8.3.8 / ^6.3.0 | 웹 번들 |
| electron | ^45.5.0 | 데스크톱 셸 |
| electron-builder | ^26.18.0 | .dmg 패키징 |
| @xterm/xterm (+ addon-fit·search·web-links·webgl) | 5.5.0 (addon-webgl 0.18.0) | 터미널 화면, WebGL 렌더링 |
| SwiftTerm(iOS 앱) | 1.99.6 | 폰의 터미널 화면. vim·top·claude처럼 커서를 옮겨 그리는 프로그램을 보이려면 VT 해석기 전체가 필요해 직접 만들지 않았다. 웹뷰에 xterm.js를 올리는 것보다 한글 입력·선택·VoiceOver가 iOS 방식으로 된다. MIT. 1.18 이하는 Xcode의 Metal 도구를 따로 받아야 빌드돼 그 뒤 판을 쓴다. 정확한 판으로 고정했고, Xcode에서 처음 빌드할 때 SwiftTermBuildInfoPlugin을 한 번 “Trust & Enable” 해야 한다 |
| uqr | 0.1.3 | 폰 연결 QR 만들기(의존성 없음. 링크에 일회용 비밀이 있어 외부 서비스를 쓰지 않는다) |
| node-pty | 1.1.0 | 터미널 pty(네이티브 모듈, darwin prebuild 사용) |
| typescript / tsx / concurrently | ^7.0.2 / ^4.23.15 / ^10.0.7 | 개발 도구 |
| bun (런타임, `bun test`, `Bun.build`) | — | 테스트 러너, Electron 메인 번들 |

## 참고한 프로젝트 / 크레딧

- **[ruri](https://github.com/justin06lee/ruri)** (MIT, © 2026 justin06lee) — 앱 구조(Electron + Node 서버 + React), iOS·Tailscale 접속 설계를 참고했다.
- **[Orca](https://github.com/stablyai/orca)** (MIT) — ui 부품과 토큰·치수를 가져왔고(`THIRD_PARTY_NOTICES.md`), 터미널 구성(node-pty + xterm WebGL)을 참고했다.
- **[yagami](https://github.com/justin06lee/yagami)** (MIT, © 2026 justin06lee) — 라이브러리로 사용해 각 사용자의 로그인된 CLI를 구동한다. yagami README에 "Personal use only" 안내가 있으므로 **본인 계정으로만 사용**한다. 배포 전 약관 검토 필요.

라이선스 고지는 `THIRD_PARTY_NOTICES.md` 참고.

## 안전 모델(금융 팩)

- 에이전트는 게이트웨이 MCP로 토스의 **read·prepare** 도구만 본다. 주문 제출(commit) 도구는 에이전트에게 보이지 않는다.
- prepare는 승인 대기열에 쌓이고, 사용자가 앱에서 확인(nonce)해야 서버가 다시 prepare한 뒤 제출한다.
- 제출 직전에 환율·가격·순자산을 다시 조회하고 가드(`server/guards/finance.ts`)가 `automation/rules.json`의 한도와 중단 조건을 검사한다. 조회 실패·해석 불가·알 수 없는 조건은 모두 **주문 차단**이다.
- 템플릿의 한도는 0이라, 사용자가 직접 정하기 전에는 어떤 주문도 통과하지 않는다.
- 토스 응답 형태는 로컬 토스 MCP 소스 기준이며 실서버 응답과의 대조는 아직 하지 않았다(확인 필요).

## 개발·패키징

```
bun install
bun run dev         # 서버 7777 + UI 5173. 서버가 출력하는 `웹 접속:` URL(토큰 포함)로 접속
bun run desktop     # 웹·메인 빌드 후 Electron 창 실행
bun run build:app   # dist/*.dmg 생성(서명 안 함, 개인용)
bun run typecheck
bun test
bun run smoke       # 임시 HOME·가짜 하네스로 앱을 띄워 점검(Chrome 필요)
bun run check:ui    # 오류 화면·스크롤 동작 점검(Chrome 필요, inspect는 숨긴 Electron 창)
bun run perf        # 긴 채팅의 입력·스트리밍 시간 측정(Chrome 필요)
```

- **앱 설치·업데이트**: `bun run build:app` 뒤 실행 중인 가온을 끄고 `dist/Gaon-<버전>-arm64.dmg`를 열어 Applications로 끌어 넣는다(또는 `dist/mac-arm64/Gaon.app`을 `/Applications`에 덮어쓴다). 서명하지 않아 처음 열 때 막히면 우클릭 → 열기.
- **node-pty**: `bun install` 뒤 `postinstall`이 prebuild의 `spawn-helper`에 실행 권한을 붙인다(1.1.0 prebuild에 빠져 있어 `posix_spawnp failed`가 난다). bun에서는 node-pty가 동작하지 않으므로 서버는 node(tsx)·Electron에서만 돌리고, `bun test`의 터미널 테스트는 파이프로 도는 `server/terminal/pipePty.ts`를 쓴다.
- **아이콘**: `build/icon.png`(1024px 원본)와 `build/icon.icns`. 시안은 Claude Design 캔버스에서 골랐다(A안 · ㄱㅇ 모노그램).

Electron 바이너리 설치가 막혀 있으면 `node node_modules/electron/install.js`를 한 번 실행한다(`package.json`의 `trustedDependencies`에 electron이 있어 새 `bun install`은 자동으로 받는다).

## 팩 만들기

팩은 `pack.json`(zod 스키마 `server/packs/schema.ts`로 검증)과 `templates/`(새 워크스페이스에 복사되는 시작 파일·스킬)로 이루어진 폴더다.

- 위젯: markdown, table, metric, chart, approvals, files, chat, custom
- MCP 도구는 등급(read / prepare / commit)을 선언해야 하고, 등급이 없는 도구는 에이전트에게 노출되지 않는다.
- 앱 안에서 에이전트와 대화하며 스킬·팩 초안을 만들 수 있다. 저장할 때 commit 도구와 실행 명령 목록을 사용자가 직접 확인해야 하며, 결과는 `user-packs/`(개발) 또는 앱 데이터 폴더(패키징)에 저장된다.
- 예시: `packs/finance/`

## 이름

플랫폼 이름은 가온(Gaon)이다. 앱 이름은 `shared/brand.ts` 한 곳에서 바꾼다(패키징 이름 `electron-builder.yml`의 `productName`은 따로 맞춰야 한다).

## 이슈에서 목표 만들기

채팅에 `/goal #12`를 적으면 현재 저장소의 이슈를 `gh`로 읽어 목표 칸을 채웁니다. 읽고 고친 뒤 시작합니다.

## 목표 반복·기록과 계정

- 시작 시각을 정하면 `매일 반복`을 고를 수 있습니다. 완료했을 때만 다음 날 다시 예약합니다. 앱을 다시 켜면 일시정지되며, 재개하면 다시 예약합니다.
- 목표를 펼치거나 `/goal` 상자를 열면 지난 목표와 비용 합계가 보입니다.
- 설정 > 계정에서 Claude 계정을 추가·전환합니다. 로그인은 안내된 명령을 터미널에서 직접 실행합니다. 기록·설정은 같이 쓰고 로그인과 사용자 범위 MCP 설정은 계정별입니다.
