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

echo "모양 값이 Theme.swift에만 있는지…"
if grep -nE '\b(Color)?\.(red|green|blue|orange|yellow|purple|pink|gray|white|black|accentColor)\b|[sS]pacing: [1-9]|cornerRadius: [0-9]|lineWidth: [0-9]|\.padding\([^)]*\b[1-9][0-9]*\)|\.system\(size:|[^a-zA-Z]opacity\([0-9.]|(width|height|Width|Height): [1-9]|minLength: [1-9]|Color\(\.|hex: 0x' $(grep -l SwiftUI Gaon/*.swift | grep -v Theme.swift); then
  echo "위 값을 Gaon/Theme.swift의 토큰으로 바꾸세요" >&2
  exit 1
fi

echo "Tailscale 주소로 페어링할 수 있는지(ATS 예외)…"
[ "$(/usr/libexec/PlistBuddy -c 'Print :NSAppTransportSecurity:NSExceptionDomains:100.64.0.0/10:NSExceptionAllowsInsecureHTTPLoads' Gaon/Info.plist)" = true ] || { echo "Info.plist에 100.64.0.0/10 예외가 없습니다" >&2; exit 1; }

echo "로직 검사(Models, Feed, ChatLogic, Outbox, Markdown, PairLink, TerminalLogic, Changes, Theme)…"
OUT=$(mktemp -d)
xcrun swiftc Gaon/Models.swift Gaon/Feed.swift Gaon/ChatLogic.swift Gaon/Outbox.swift Gaon/Markdown.swift Gaon/PairLink.swift Gaon/TerminalLogic.swift Gaon/Changes.swift Gaon/Theme.swift Tests/main.swift -o "$OUT/logic" -swift-version 6 -module-name Logic
"$OUT/logic"
rm -rf "$OUT"
echo "OK"
