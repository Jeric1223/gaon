# 개발 안내

가온을 직접 빌드하거나 고칠 때 보는 문서다. 쓰는 법은 [README](../README.md)에 있다.

## 구조

- `shared/` — 서버·웹 공용 타입(`brand.ts`, `protocol.ts`, `pack.ts`)
- `server/` — 127.0.0.1 HTTP+WS 서버, 게이트웨이 MCP, 승인 큐
- `web/` — React 창
- `packs/` — 팩(금융 등)
- `desktop/` — Electron 메인(서버 임베드, Keychain `safeStorage`로 비밀값 암호화 저장)
- `scripts/` — 메인 번들 스크립트(`build-main.ts`)

## 개발·패키징

```
bun install
bun run dev         # 서버 7777 + UI 5173. 서버가 출력하는 `웹 접속:` URL(토큰 포함)로 접속
bun run desktop     # 웹·메인 빌드 후 Electron 창 실행
bun run build:app   # dist/*.dmg 생성(임시 서명, 공증 안 함)
bun run typecheck
bun test
bun run test:fast   # 같은 테스트를 6개씩 동시에
bun run smoke       # 임시 HOME·가짜 하네스로 앱을 띄워 점검(Chrome 필요)
bun run check:ui    # 오류 화면·스크롤 동작 점검, 3개씩 동시에 돌리고 실패한 것만 혼자 한 번 더(Chrome 필요, inspect는 숨긴 Electron 창)
bun run check:tray  # 임시 HOME의 Electron에서 메뉴 막대·창 닫기·종료 점검(창이 잠깐 뜬다)
GAON_DB_TEST=1 bun test ./server/db/driver.docker.test.ts  # 임시 MySQL·MariaDB·PostgreSQL 컨테이너로 DB 드라이버 점검(Docker 필요, 없으면 건너뜀)
bun run perf        # 긴 채팅의 입력·스트리밍 시간 측정(Chrome 필요)
```

- **앱 설치·업데이트**: `bun run build:app` 뒤 실행 중인 가온을 끄고 `dist/Gaon-<버전>-arm64.dmg`를 열어 Applications로 끌어 넣는다(또는 `dist/mac-arm64/Gaon.app`을 `/Applications`에 덮어쓴다). 내려받은 앱이 처음에 막히면 README의 [설치](../README.md#설치)를 따른다. SDK에 딸려 오는 Claude Code 실행 파일은 앱에 넣지 않는다(사용자가 설치한 `claude`를 쓴다, `electron-builder.yml`).
- **자동 릴리스**: `package.json`의 `version`을 올려 `main`에 push하면 `.github/workflows/release.yml`이 타입 검사·테스트·빌드를 하고 `v<버전>` 릴리스에 dmg를 올린다. 그 버전의 릴리스(초안 포함)가 이미 있으면 건너뛴다.
- **node-pty**: `bun install` 뒤 `postinstall`이 prebuild의 `spawn-helper`에 실행 권한을 붙인다(1.1.0 prebuild에 빠져 있어 `posix_spawnp failed`가 난다). bun에서는 node-pty가 동작하지 않으므로 서버는 node(tsx)·Electron에서만 돌리고, `bun test`의 터미널 테스트는 파이프로 도는 `server/terminal/pipePty.ts`를 쓴다.
- **아이콘**: `build/icon.png`(1024px 원본)와 `build/icon.icns`. 시안은 Claude Design 캔버스에서 골랐다(A안 · ㄱㅇ 모노그램).

Electron 바이너리 설치가 막혀 있으면 `node node_modules/electron/install.js`를 한 번 실행한다(`package.json`의 `trustedDependencies`에 electron이 있어 새 `bun install`은 자동으로 받는다).

## 사용한 패키지

| 패키지 | 버전 | 용도 |
|---|---|---|
| @justin06lee/yagami | 0.17.0 | Claude Code / Codex / Gemini CLI 구동 라이브러리 |
| @modelcontextprotocol/sdk | ^1.32.2 | 게이트웨이 MCP 서버·클라이언트 |
| react / react-dom | ^19.3.1 | UI |
| zustand | ^5.1.0 | 웹 상태 관리 |
| zod | ^4.6.7 | 팩 스키마 검증 |
| ws | ^8.23.0 | WebSocket 서버 |
| vite / @vitejs/plugin-react | ^8.3.8 / ^6.3.0 | 웹 번들 |
| electron | ^45.5.0 | 데스크톱 셸 |
| electron-builder | ^26.18.0 | .dmg 패키징 |
| @xterm/xterm (+ addon-fit·search·web-links·webgl) | 5.5.0 (addon-webgl 0.18.0) | 터미널 화면, WebGL 렌더링 |
| SwiftTerm(iOS 앱) | 1.99.6 | 폰의 터미널 화면. vim·top·claude처럼 커서를 옮겨 그리는 프로그램을 보이려면 VT 해석기 전체가 필요해 직접 만들지 않았다. 웹뷰에 xterm.js를 올리는 것보다 한글 입력·선택·VoiceOver가 iOS 방식으로 된다. MIT. 1.18 이하는 Xcode의 Metal 도구를 따로 받아야 빌드되고, 그 뒤 판은 빌드 플러그인을 사람이 신뢰해 줘야 해서 `xcodebuild`가 막힌다. 그래서 소스를 고치지 않고 `ios/Vendor/SwiftTerm`에 두고 플러그인만 뺐다(플러그인이 만들던 두 파일은 `Generated/`에 있다) |
| mysql2 | ^3.27.0 | MySQL·MariaDB 접속. 결과를 받다가 멈출 수 있어 500행만 받고 기다린다. MIT |
| pg / pg-cursor | ^8.23.1 / ^2.22.1 | PostgreSQL 접속과 나눠 받기. pg만으로는 결과를 모두 메모리에 받는다. MIT |
| uqr | 0.1.3 | 폰 연결 QR 만들기(의존성 없음. 링크에 일회용 비밀이 있어 외부 서비스를 쓰지 않는다) |
| node-pty | 1.1.0 | 터미널 pty(네이티브 모듈, darwin prebuild 사용) |
| typescript / tsx / concurrently | ^7.0.2 / ^4.23.15 / ^10.0.7 | 개발 도구 |
| bun (런타임, `bun test`, `Bun.build`) | — | 테스트 러너, Electron 메인 번들 |

## 팩 만들기

팩은 `pack.json`(zod 스키마 `server/packs/schema.ts`로 검증, `id`와 `name`만 필수)이 있는 폴더다. 아래 폴더는 모두 선택이고, 붙이거나 "내 팩으로 저장"할 때 있는 것이 함께 복사된다.

| 폴더 | 붙일 때 |
| --- | --- |
| `widgets/`, `scripts/`, `docs/` | 팩 사본(`.gaon/packs/<id>/`)에만 둔다. 앱은 스크립트를 실행하지 않는다 |
| `skills/<이름>/SKILL.md` | 팩 사본과 프로젝트의 `.claude/skills/<이름>/` |
| `templates/` | 팩 사본과 프로젝트 폴더(새 워크스페이스와 기존 폴더 모두) |

- 있는 파일은 덮어쓰지 않고 화면에 알린다. 같은 이름의 스킬이 있으면 그 스킬은 폴더째 건너뛴다. 붙이다 실패하면 이번에 만든 것만 지운다.
- 뗄 때는 `skills/`에서 넣은 스킬(`installed.json`에 기록) 중 내용이 그대로인 것만 지운다. 고친 스킬과 `templates/`로 만든 파일(그 안의 `.claude/skills/` 포함)은 남는다.
- 링크가 든 팩은 붙이지 않는다. `templates/`는 `.claude/`의 `skills/` 밖, `.mcp.json`, `.codex/`, `.git/`, `.gaon/`에 쓸 수 없다.
- 복사된 스킬의 `schedule`은 자동 승인되지 않는다.
- 팩의 `SKILL.md` 머리말은 `name`, `description`, `schedule`, `argument-hint`, `arguments`, `disable-model-invocation`, `user-invocable`, `when_to_use`, `license`, `version`, `metadata`만 쓸 수 있고, 본문에 `` !`명령` ``을 쓸 수 없다. `allowed-tools`·`hooks`·본문 명령은 승인 없이 권한을 넓히거나 명령을 돌리기 때문이다. 스킬 폴더의 `.claude-plugin/`, `.mcp.json`, `agents/openai.yaml`도 거부한다.

- 위젯: markdown, table, metric, chart, approvals, files, chat, custom
- MCP 도구는 등급(read / prepare / commit)을 선언해야 하고, 등급이 없는 도구는 에이전트에게 노출되지 않는다.
- 앱 안에서 에이전트와 대화하며 스킬·팩 초안을 만들 수 있다. 저장할 때 commit 도구와 실행 명령 목록을 사용자가 직접 확인해야 하며, 결과는 `user-packs/`(개발) 또는 앱 데이터 폴더(패키징)에 저장된다.
- 예시: `packs/finance/`

### 말로 만드는 도구

"도구"는 화면(팩 탭과 위젯 파일), 스킬, 스크립트, 문서, 링크(browser 위젯), MCP 중 하나다. 에이전트는 작업 폴더(worktree면 그 worktree)의 `.gaon/drafts/<채팅 id>/`에 `tool.json`과 `widgets/`·`skills/`·`scripts/`·`docs/`를 쓰고, 응답이 성공해서 끝나면 `server/packs/toolDraft.ts`가 워크스페이스의 `my-` 팩에 넣는다. 실패하거나 멈춘 응답의 초안은 넣지 않는다.

- `my-` 팩이 없으면 "<폴더 이름> 도구"를 만들고(승인해야 반영), 하나면 거기에 더하고, 둘 이상이면 화면에서 고른다. 고를 때까지 초안은 `.gaon/pending/<id>/`에 남고, 앱을 다시 켜도 팩 메뉴의 "팩 고르기"에서 고를 수 있다(남은 목록은 앱의 승인 기록에 두므로 저장소에 딸려 온 폴더는 보이지 않는다). 겹치는 탭·파일·스킬·기록 이름은 `-2`를 붙인다. 내용이 다른 같은 이름의 MCP는 넣지 않는다.
- 새 팩과 `mcp`·`secrets`·`network`·`records`·위젯 도구 변경은 승인 창을 거친다. 스킬은 팩이 승인된 뒤에 `.claude/skills/`에 넣는다.
- MCP가 없는 팩은 만들고 붙이고 떼도 채팅을 닫지 않는다. 열린 채팅은 새 스킬을 모르므로 새 채팅부터 쓸 수 있다(Claude CLI에서 확인). Codex는 `.claude/skills/`를 읽지 않는다(codex-cli 0.179.0에서 확인). 스킬은 워크스페이스에 설치하므로, 자체 `.claude/skills/`가 있는 worktree의 Claude 채팅에는 보이지 않는다(Claude Code 2.1.332에서 확인. 없으면 원래 저장소의 것을 읽는다). worktree 채팅이 열려 있으면 알림에 적는다.

### 도구 묶어서 저장

`server/packs/bundle.ts`가 붙어 있는 팩의 승인본에서 고른 것만 새 id의 내 팩(`user-packs/<id>`, 설치 앱은 사용자 데이터 폴더)으로 만든다. 원본은 읽기만 한다.

- 화면은 위젯 파일, 그 파일이나 스킬이 `.gaon/packs/<옛 id>/`로 가리키는 팩 파일을 함께 담고 새 id로 바꾼다. 프로젝트에서 고친 설치 스킬은 고친 내용을 담는다.
- `mcp`·`secrets`·`network`·`records`·`guard`는 고른 화면에 필요한 것만 담는다. 승인 화면(approvals)은 그 팩의 MCP를 모두 담는다. 스킬만 고르면 MCP는 담지 않고 알린다. `summary`·`theme`·`templates`는 담지 않는다.
- 이름이 같은데 내용이 다른 MCP·파일·기록, 두 MCP의 같은 도구 이름, commit 도구를 가져오는 팩의 서로 다른 `guard`는 합치지 않고 이유를 보인다. 링크와 SKILL.md 검사에 걸리는 것도 거부한다.
- 저장은 미리 본 내용의 지문이 같고 commit 도구와 명령줄을 모두 확인했을 때만 한다. `pack.json`을 맨 끝에 써서 실패하거나 중간에 멈춘 팩은 목록에 들지 않는다.
- 저장한 팩을 붙이는 것은 다른 저장된 팩과 같다(팩 메뉴에서 고르는 것이 승인이다).

## 이름

플랫폼 이름은 가온(Gaon)이다. 앱 이름은 `shared/brand.ts` 한 곳에서 바꾼다(패키징 이름 `electron-builder.yml`의 `productName`은 따로 맞춰야 한다).
