import Foundation

// 앱의 모양을 정하는 값은 모두 이 파일에 둔다. 다른 파일에 숫자나 색 이름을 직접 쓰면 check.sh가 막는다.
// 글꼴은 고정 크기 대신 글자 스타일을 써서 아이폰의 글자 크기 설정을 따른다.

/// 요소 사이의 간격과 안쪽 여백.
enum Space {
    static let hair: CGFloat = 1
    static let xxs: CGFloat = 2
    static let xs: CGFloat = 4
    static let s: CGFloat = 6
    static let m: CGFloat = 8
    static let l: CGFloat = 12
    static let xl: CGFloat = 16
    static let xxl: CGFloat = 24
    /// 내 말풍선 왼쪽, 첫 화면 위쪽처럼 크게 비우는 자리.
    static let wide: CGFloat = 40
    /// 목록의 들여쓰기. 깊은 목록이 화면을 벗어나지 않게 다섯 단계까지만.
    static func indent(_ depth: Int) -> CGFloat { CGFloat(min(depth, 5)) * 18 }
}

enum Radius {
    static let s: CGFloat = 8
    static let m: CGFloat = 12
    static let l: CGFloat = 16
    static let xl: CGFloat = 20
}

enum Size {
    /// 손가락으로 누르는 것의 최소 크기.
    static let tap: CGFloat = 44
    /// 도구 한 줄. 여럿이 이어지므로 조금 낮다.
    static let row: CGFloat = 36
    static let dot: CGFloat = 10
    static let icon: CGFloat = 18
    static let photo: CGFloat = 64
    static let quoteBar: CGFloat = 3
    static let scanFrame: CGFloat = 250
    static let scanLine: CGFloat = 4
    /// 안에서 따로 스크롤하는 상자의 최대 높이.
    static let boxShort: CGFloat = 180
    static let boxTall: CGFloat = 260
    static let tableCell: CGFloat = 260
}

/// 터미널 색. 웹의 터미널 토큰(web/src/styles.css의 --background, --foreground, --term-*)과 같은 값이다.
struct TerminalPalette: Equatable {
    var background: UInt32
    var foreground: UInt32
    /// ANSI 16색: 검정·빨강·초록·노랑·파랑·자주·청록·흰색, 그리고 밝은 색 여덟.
    var ansi: [UInt32]

    static let light = TerminalPalette(background: 0xFFFFFF, foreground: 0x13161C, ansi: [
        0x24292F, 0xC4242B, 0x1B7A3A, 0x8F6100, 0x0B57B8, 0x8344D4, 0x13757D, 0x6B7480,
        0x5A636E, 0xA3141F, 0x12612B, 0x744D00, 0x0A60CF, 0x6B35B3, 0x0F5F66, 0x8A939D])
    static let dark = TerminalPalette(background: 0x131519, foreground: 0xEDEFF2, ansi: [
        0x4B525C, 0xF87A70, 0x45B85C, 0xD6A02C, 0x5EA8FB, 0xBD8EFB, 0x3FC2CC, 0xB4BCC6,
        0x7D858F, 0xFFA39A, 0x5FD174, 0xE6B84A, 0x80C1FF, 0xD5ADFF, 0x5CD3DB, 0xEEF3F8])
}

#if canImport(UIKit)
import SwiftUI
import UIKit

/// 뜻으로 부르는 색. 라이트에서는 흰 바탕에 작은 글씨로 써도 읽히게 어둡고, 다크에서는 밝다.
enum Tone {
    static let accent = Color(light: 0x2F5DB5, dark: 0x5C8EF0)
    /// 사용자의 답을 기다린다.
    static let attention = Color(light: 0x9A5B00, dark: 0xE6A23C)
    static let danger = Color(light: 0xC4242B, dark: 0xF87A70)
    static let ok = Color(light: 0x1B7A3A, dark: 0x45B85C)
    static let info = Color(light: 0x0B57B8, dark: 0x5EA8FB)
    static let renamed = Color(light: 0x8344D4, dark: 0xBD8EFB)
    static let idle = Color.secondary
    /// 말풍선·코드·입력창의 바탕.
    static let card = Color(.secondarySystemBackground)
    static let line = Color(.separator)
    static let faint = Color(.quaternarySystemFill)
    /// 카메라 화면 위의 글과 그 바탕.
    static let onCamera = Color.white
    static let cameraShade = Color.black.opacity(0.6)
    /// 강조색 위의 글.
    static let onAccent = Color.white

    /// 카드·배지·diff 줄의 옅은 바탕.
    static func fill(_ color: Color) -> Color { color.opacity(0.14) }
}

/// 여러 화면이 같이 쓰는 글꼴. 나머지는 시스템 글자 스타일(.body, .footnote …)을 그대로 쓴다.
enum Face {
    static let cardTitle = Font.subheadline.weight(.medium)
    static let code = Font.footnote.monospaced()
    static let codeSmall = Font.caption.monospaced()
    static let address = Font.callout.monospaced()
    static let badge = Font.caption.weight(.semibold)
    static let hero = Font.largeTitle.weight(.light)
}

extension Color {
    init(hex: UInt32) { self.init(uiColor: UIColor(hex: hex)) }
    init(light: UInt32, dark: UInt32) { self.init(uiColor: UIColor { UIColor(hex: $0.userInterfaceStyle == .dark ? dark : light) }) }
}

extension UIColor {
    convenience init(hex: UInt32) {
        self.init(red: CGFloat(hex >> 16 & 255) / 255, green: CGFloat(hex >> 8 & 255) / 255, blue: CGFloat(hex & 255) / 255, alpha: 1)
    }
}

extension View {
    /// 권한·질문·실패처럼 눈에 띄어야 하는 것을 담는 상자.
    func card(_ tone: Color) -> some View {
        padding(Space.l)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Tone.fill(tone), in: RoundedRectangle(cornerRadius: Radius.m))
    }

    /// 아이콘만 있는 버튼. 글자를 아주 크게 해도 줄을 밀어내지 않게 어느 크기에서 멈춘다.
    func iconTap() -> some View {
        frame(minWidth: Size.tap, minHeight: Size.tap).contentShape(.rect).dynamicTypeSize(...DynamicTypeSize.accessibility1)
    }
}

/// 긴 글을 담는 상자. 높이를 막고 안에서 스크롤하되, 글자를 아주 크게 하면 몇 줄 못 보므로 막지 않는다.
private struct BoxHeight: ViewModifier {
    let limit: CGFloat
    @Environment(\.dynamicTypeSize) private var type
    func body(content: Content) -> some View { content.frame(maxHeight: type.isAccessibilitySize ? nil : limit).fixedSize(horizontal: false, vertical: true) }
}

extension View {
    func boxHeight(_ limit: CGFloat) -> some View { modifier(BoxHeight(limit: limit)) }
}

/// 옆으로 놓다가, 글자를 아주 크게 하면 아래로 쌓는다.
struct AdaptiveStack<Content: View>: View {
    var alignment: VerticalAlignment = .center
    var spacing: CGFloat = Space.m
    @ViewBuilder let content: Content
    @Environment(\.dynamicTypeSize) private var type

    var body: some View {
        let layout = type.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: spacing)) : AnyLayout(HStackLayout(alignment: alignment, spacing: spacing))
        layout { content }
    }
}
#endif
