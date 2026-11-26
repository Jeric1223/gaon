# Third-Party Notices

## ruri — https://github.com/justin06lee/ruri
MIT License, Copyright (c) 2026 justin06lee
구조·iOS 연결 방식·scope 설계를 참고했다. 다음은 ruri 코드를 가져온 파일이다(각 파일 첫 줄에 출처 표기).
- `server/terminal/scrollback.ts`, `server/terminal/scrollback.test.ts`: ruri `server/scrollback.ts`(+테스트)를 그대로 복사
- `server/terminal/terminals.ts`: ruri `server/terminal.ts`의 expect pty 실행부(`expectScript`, `dimension`, 크기 변경 제어열, 시작 시 ^L)를 가져와 가온 연결 구조에 맞게 고쳐 씀
- `web/src/components/terminal/TerminalView.tsx`: ruri `web/src/components/Terminal.tsx`의 xterm 연결부를 고쳐 씀
- `server/usage/claude.ts`: ruri `server/usage.ts`의 Claude 사용량 조회(엔드포인트·응답 해석·429 백오프)와 `server/accounts.ts`의 `keychainService`를 고쳐 씀
- `server/git/diff.ts`, `server/git/diff.test.ts`: ruri `server/diff.ts`(+테스트)를 복사(파일 읽기용 `readBefore`만 뺌)
- `web/src/components/DiffView.tsx`: ruri `web/src/components/Diff.tsx`의 줄 번호 계산·줄 구조를 고쳐 씀
- `server/git/status.ts`: ruri `server/gitState.ts`의 잠금 없는 git 조회 방식을 참고해 새로 씀
- `server/files/view.ts`의 `listAllFiles`: ruri `server/finder.ts`의 건너뛸 폴더 목록(SKIP)을 참고해 새로 씀(코드 복사 없음)
- `server/commands/list.ts`: ruri `server/commands.ts`의 "하네스가 프롬프트로 받는 명령을 / 메뉴에 함께 띄우기" 방식을 참고해 새로 씀(코드 복사 없음)

## yagami — https://github.com/justin06lee/yagami
MIT License, Copyright (c) 2026 justin06lee
(npm 의존성으로 사용. 코드 복사 없음.)

MIT License 전문: 위 두 저장소의 LICENSE 파일을 따른다.

## Orca — https://github.com/stablyai/orca
웹 UI의 색 토큰·치수(헤더 36px, 탭 행 32px, 채팅 폭 46rem)·레이아웃 구성을 참고했다.
다음 파일은 Orca `src/renderer/src/` 아래 같은 경로의 코드를 **그대로 복사**했다(각 파일 첫 줄에 출처 표기).
- `web/src/components/ui/*` (shadcn 기반 UI 부품: button, dialog, dropdown-menu, popover, select, command 등)
- `web/src/lib/class-names.ts`, `web/src/lib/keyboard/*`, `web/src/lib/overlay-interaction/*`, `web/src/lib/text-input/ime/*`, `web/src/lib/wheel-scroll-delta.ts`
`web/src/i18n/use-translate.ts`는 복사가 아니라 Orca i18n을 대체하는 자체 코드다.
`web/src/fonts/Geist-Variable.woff2`는 Orca 저장소에서 가져온 Geist 폰트이며, 라이선스는 SIL OFL 1.1로 알고 있으나 Orca 저장소에 라이선스 파일이 없어 **확인 필요**.

```
MIT License

Copyright (c) 2026 Lovecast Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## uPlot — https://github.com/leeoniya/uPlot

`uplot` 1.6.32의 `dist/uPlot.iife.min.js`, `dist/uPlot.min.css`를 수정 없이 custom 위젯 iframe에 인라인한다(`web/src/widgets/Custom.tsx`). 위젯이 외부 네트워크 없이 차트를 그리게 하기 위해서다.

```
The MIT License (MIT)

Copyright (c) 2022 Leon Sorokin

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```
