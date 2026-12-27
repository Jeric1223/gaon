#!/bin/sh
# Xcode 없이(CLT만) Swift 소스를 타입체크한다. Mac Catalyst 타깃으로 iOS SDK와 같은 UIKit/SwiftUI를 쓴다.
# 실행·시뮬레이터 검증은 아니다. ruri ios/demo/mac.sh의 check 방식을 따랐다.
set -eu
cd "$(dirname "$0")"
SDK=$(xcrun --sdk macosx --show-sdk-path)
SUPPORT="$SDK/System/iOSSupport"
[ -d "$SUPPORT/System/Library/Frameworks/UIKit.framework" ] || { echo "Mac Catalyst SDK 없음: $SDK" >&2; exit 1; }
# SwiftTerm(SPM)은 받지 않으므로 그것을 쓰는 한 파일은 겉모양만 같은 것으로 바꿔 본다. 진짜는 xcodebuild가 확인한다.
SOURCES="$(find Gaon -name '*.swift' ! -name TerminalSurface.swift | sort) Tests/TerminalSurfaceStub.swift"
echo "타입체크 $(echo "$SOURCES" | wc -w | tr -d ' ')개 파일…"
# shellcheck disable=SC2086
xcrun swiftc -typecheck $SOURCES \
  -target arm64-apple-ios17.0-macabi -sdk "$SDK" \
  -Fsystem "$SUPPORT/System/Library/Frameworks" -I "$SUPPORT/usr/lib/swift" -L "$SUPPORT/usr/lib/swift" \
  -swift-version 6 -parse-as-library -module-name Gaon

echo "로직 검사(Models, Feed, ChatLogic, Markdown, PairLink, TerminalLogic, Changes)…"
OUT=$(mktemp -d)
xcrun swiftc Gaon/Models.swift Gaon/Feed.swift Gaon/ChatLogic.swift Gaon/Markdown.swift Gaon/PairLink.swift Gaon/TerminalLogic.swift Gaon/Changes.swift Tests/main.swift -o "$OUT/logic" -swift-version 6 -module-name Logic
"$OUT/logic"
rm -rf "$OUT"
echo "OK"
