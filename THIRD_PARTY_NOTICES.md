# Third-Party Notices

## ruri — https://github.com/justin06lee/ruri
MIT License, Copyright (c) 2026 justin06lee
(구조·iOS 연결 방식·scope 설계만 참고했다. 저장소 안에서 ruri를 언급하는 파일은 README와 이 문서뿐이며, 직접 작성한 코드라 복사한 파일은 없다고 판단한다. 단 ruri 소스와의 줄 단위 비교는 하지 않았다. 복사 시 이 항목에 전문을 추가한다.)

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
