# 가온 (Gaon) — Rock Lee 팩

ruri 스타일의 에이전트 셸(하네스·채팅·워크스페이스·스킬·MCP·승인 게이트) 위에, 도메인별 **팩**을 얹는 데스크톱 앱.
첫 번째 팩은 금융(Rock Lee)이다. 개인용으로 시작하며, 설치형 배포는 이후 단계다.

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
| typescript / tsx / concurrently | ^7.0.2 / ^4.23.15 / ^10.0.7 | 개발 도구 |
| bun (런타임, `bun test`, `Bun.build`) | — | 테스트 러너, Electron 메인 번들 |

## 참고한 프로젝트 / 크레딧

- **[ruri](https://github.com/justin06lee/ruri)** (MIT, © 2026 justin06lee) — 앱 구조(Electron + Node 서버 + React), iOS·Tailscale 접속 설계를 참고했다.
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
```

Electron 바이너리 설치가 막혀 있으면 `node node_modules/electron/install.js`를 한 번 실행한다(`package.json`의 `trustedDependencies`에 electron이 있어 새 `bun install`은 자동으로 받는다).

## 팩 만들기

팩은 `pack.json`(zod 스키마 `server/packs/schema.ts`로 검증)과 `templates/`(새 워크스페이스에 복사되는 시작 파일·스킬)로 이루어진 폴더다.

- 위젯: markdown, table, metric, chart, approvals, files, chat, custom
- MCP 도구는 등급(read / prepare / commit)을 선언해야 하고, 등급이 없는 도구는 에이전트에게 노출되지 않는다.
- 앱 안에서 에이전트와 대화하며 스킬·팩 초안을 만들 수 있다. 저장할 때 commit 도구와 실행 명령 목록을 사용자가 직접 확인해야 하며, 결과는 `user-packs/`(개발) 또는 앱 데이터 폴더(패키징)에 저장된다.
- 예시: `packs/finance/`

## 이름

플랫폼 이름은 가온(Gaon)이다. 앱 이름은 `shared/brand.ts` 한 곳에서 바꾼다(패키징 이름 `electron-builder.yml`의 `productName`은 따로 맞춰야 한다).
