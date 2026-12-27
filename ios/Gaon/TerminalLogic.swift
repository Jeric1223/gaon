import Foundation

/// 터미널 화면의 크기와 연결 상태를 보고 맥에 무엇을 보낼지 정한다.
/// 화면 크기를 알기 전에는 셸을 열지 않고(열자마자 다시 그리지 않게), 끊겼다 붙으면 다시 열어 놓친 출력을 받는다.
struct TerminalLink: Equatable {
    struct Size: Equatable { var cols: Int; var rows: Int }
    enum Action: Equatable { case open(Size), resize(Size) }

    private(set) var size: Size?
    private(set) var exited = false
    /// 셸을 맡은 맥 창의 연결 id. 끊겼으면 nil.
    private var conn: String?
    private var opened = false

    /// 서버가 받는 범위(1~1000)를 벗어난 크기는 화면이 접히는 중에 잠깐 나오는 값이라 보내지 않는다.
    mutating func sized(cols: Int, rows: Int) -> Action? {
        let next = Size(cols: cols, rows: rows)
        guard (2...1000).contains(cols), (2...1000).contains(rows), next != size else { return nil }
        size = next
        guard opened else { return open() }
        return conn != nil ? .resize(next) : nil
    }

    /// 창이 바뀌면(맥을 다시 켰을 때) 옛 창의 셸은 없으므로 새 창에 다시 연다.
    mutating func connected(_ to: String?) -> Action? {
        guard to != conn else { return nil }
        conn = to
        opened = false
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
        guard conn != nil, !opened, !exited, let size else { return nil }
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

/// 터미널에 나온 주소를 눌렀을 때. 화면의 글과 다른 곳을 가리킬 수 있어 웹 주소만, 확인을 받고 연다.
func webLink(_ link: String) -> URL? {
    guard let url = URL(string: link), let scheme = url.scheme?.lowercased(), ["http", "https"].contains(scheme), url.host()?.isEmpty == false else { return nil }
    return url
}
