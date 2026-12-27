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
- `ios/Gaon/Keychain.swift`: ruri `ios/Ruri/Connection/Keychain.swift`를 고쳐 씀(서비스 이름 변경, Mac Catalyst 개발용 분기 제거). 폰 앱의 나머지 Swift 파일은 ruri의 연결·화면 구조를 참고해 새로 썼다.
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

## Pretendard — https://github.com/orioncactus/pretendard

`pretendard` 1.3.9의 `dist/web/variable/pretendardvariable-dynamic-subset.css`와 woff2 조각을 수정 없이 웹 번들에 넣는다(`web/src/main.tsx`). 한글 UI 글꼴로 쓰며, 외부 CDN 없이 앱이 직접 서빙한다.

```
Copyright (c) 2021, Kil Hyung-jin (https://github.com/orioncactus/pretendard),
with Reserved Font Name Pretendard.

This Font Software is licensed under the SIL Open Font License, Version 1.1.
This license is copied below, and is also available with a FAQ at:
https://scripts.sil.org/OFL


-----------------------------------------------------------
SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007
-----------------------------------------------------------

PREAMBLE
The goals of the Open Font License (OFL) are to stimulate worldwide
development of collaborative font projects, to support the font creation
efforts of academic and linguistic communities, and to provide a free and
open framework in which fonts may be shared and improved in partnership
with others.

The OFL allows the licensed fonts to be used, studied, modified and
redistributed freely as long as they are not sold by themselves. The
fonts, including any derivative works, can be bundled, embedded, 
redistributed and/or sold with any software provided that any reserved
names are not used by derivative works. The fonts and derivatives,
however, cannot be released under any other type of license. The
requirement for fonts to remain under this license does not apply
to any document created using the fonts or their derivatives.

DEFINITIONS
"Font Software" refers to the set of files released by the Copyright
Holder(s) under this license and clearly marked as such. This may
include source files, build scripts and documentation.

"Reserved Font Name" refers to any names specified as such after the
copyright statement(s).

"Original Version" refers to the collection of Font Software components as
distributed by the Copyright Holder(s).

"Modified Version" refers to any derivative made by adding to, deleting,
or substituting -- in part or in whole -- any of the components of the
Original Version, by changing formats or by porting the Font Software to a
new environment.

"Author" refers to any designer, engineer, programmer, technical
writer or other person who contributed to the Font Software.

PERMISSION & CONDITIONS
Permission is hereby granted, free of charge, to any person obtaining
a copy of the Font Software, to use, study, copy, merge, embed, modify,
redistribute, and sell modified and unmodified copies of the Font
Software, subject to the following conditions:

1) Neither the Font Software nor any of its individual components,
in Original or Modified Versions, may be sold by itself.

2) Original or Modified Versions of the Font Software may be bundled,
redistributed and/or sold with any software, provided that each copy
contains the above copyright notice and this license. These can be
included either as stand-alone text files, human-readable headers or
in the appropriate machine-readable metadata fields within text or
binary files as long as those fields can be easily viewed by the user.

3) No Modified Version of the Font Software may use the Reserved Font
Name(s) unless explicit written permission is granted by the corresponding
Copyright Holder. This restriction only applies to the primary font name as
presented to the users.

4) The name(s) of the Copyright Holder(s) or the Author(s) of the Font
Software shall not be used to promote, endorse or advertise any
Modified Version, except to acknowledge the contribution(s) of the
Copyright Holder(s) and the Author(s) or with their explicit written
permission.

5) The Font Software, modified or unmodified, in part or in whole,
must be distributed entirely under this license, and must not be
distributed under any other license. The requirement for fonts to
remain under this license does not apply to any document created
using the Font Software.

TERMINATION
This license becomes null and void if any of the above conditions are
not met.

DISCLAIMER
THE FONT SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO ANY WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT
OF COPYRIGHT, PATENT, TRADEMARK, OR OTHER RIGHT. IN NO EVENT SHALL THE
COPYRIGHT HOLDER BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
INCLUDING ANY GENERAL, SPECIAL, INDIRECT, INCIDENTAL, OR CONSEQUENTIAL
DAMAGES, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF THE USE OR INABILITY TO USE THE FONT SOFTWARE OR FROM
OTHER DEALINGS IN THE FONT SOFTWARE.
```

## SwiftTerm — https://github.com/migueldeicaza/SwiftTerm

iOS 앱의 터미널 화면에 1.99.6(커밋 `2ac12e98beadedc67cd56e622285a38f369075b8`)을 쓴다(`ios/Gaon/TerminalSurface.swift`). `Sources/SwiftTerm`의 Swift 소스를 고치지 않고 `ios/Vendor/SwiftTerm`에 복사했다. 문서와 Metal 셰이더는 뺐고, `Package.swift`는 새로 썼으며, 원본의 빌드 플러그인이 만드는 두 파일을 `Generated/`에 넣었다. swift-argument-parser, swift-png는 쓰지 않는다.

```
MIT License

Copyright (c) 2019-2026 Miguel de Icaza (https://github.com/migueldeicaza)
Copyright (c) 2017-2019, The xterm.js authors (https://github.com/xtermjs/xterm.js)
Copyright (c) 2014-2016, SourceLair Private Company (https://www.sourcelair.com)
Copyright (c) 2012-2013, Christopher Jeffrey (https://github.com/chjj/)
Copyright (c) 2016 Ryan L McIntyre (Powerline Extra Symbols flame silhouette, https://github.com/ryanoasis/powerline-extra-symbols)

Permission is hereby granted, free of charge, to any person obtaining
a copy of this software and associated documentation files (the
"Software"), to deal in the Software without restriction, including
without limitation the rights to use, copy, modify, merge, publish,
distribute, sublicense, and/or sell copies of the Software, and to
permit persons to whom the Software is furnished to do so, subject to
the following conditions:

The above copyright notice and this permission notice shall be
included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE
LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION
OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION
WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```
