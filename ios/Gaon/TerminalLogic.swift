import Foundation

/// 터미널 화면의 크기와 연결 상태를 보고 맥에 무엇을 보낼지 정한다.
/// 화면 크기를 알기 전에는 셸을 열지 않고(열자마자 다시 그리지 않게), 끊겼다 붙으면 다시 열어 놓친 출력을 받는다.
struct TerminalLink: Equatable {
    struct Size: Equatable { var cols: Int; var rows: Int }
    enum Action: Equatable { case open(Size), resize(Size) }

    private(set) var size: Size?
    private(set) var exited = false
    private var online = false
    private var opened = false

    /// 서버가 받는 범위(1~1000)를 벗어난 크기는 화면이 접히는 중에 잠깐 나오는 값이라 보내지 않는다.
    mutating func sized(cols: Int, rows: Int) -> Action? {
        let next = Size(cols: cols, rows: rows)
        guard (2...1000).contains(cols), (2...1000).contains(rows), next != size else { return nil }
        size = next
        guard opened else { return open() }
        return online ? .resize(next) : nil
    }

    mutating func connected(_ on: Bool) -> Action? {
        guard on != online else { return nil }
        online = on
        if !on { opened = false }
        return open()
    }

    mutating func exit() {
        exited = true
        opened = false
    }

    /// 끝난 셸 자리에 새로 연다.
    mutating func restart() -> Action? {
        exited = false
        return open()
    }

    private mutating func open() -> Action? {
        guard online, !opened, !exited, let size else { return nil }
        opened = true
        return .open(size)
    }
}

/// 키보드에 없는 키. 방향키는 프로그램이 정한 방식(vim 등)에 맞춰 터미널 부품이 보낸다.
enum TerminalKey: Hashable {
    case text(String)
    case up, down, left, right
    case paste, hideKeyboard

    static let escape = TerminalKey.text("\u{1b}")
    static let tab = TerminalKey.text("\t")
    static let interrupt = TerminalKey.text("\u{3}")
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

/// 터미널에 나온 주소를 눌렀을 때. 화면의 글과 다른 곳을 가리킬 수 있어 웹 주소만, 확인을 받고 연다.
func webLink(_ link: String) -> URL? {
    guard let url = URL(string: link), let scheme = url.scheme?.lowercased(), ["http", "https"].contains(scheme), url.host()?.isEmpty == false else { return nil }
    return url
}
