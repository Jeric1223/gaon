import Foundation

/// 셸 출력을 글자로 그리기 위한 간이 화면. 색·OSC 같은 이스케이프 시퀀스는 버리고, 줄바꿈·`\r` 덮어쓰기·백스페이스만 처리한다.
/// 커서 이동으로 화면을 다시 그리는 프로그램(vim, top 등)은 제대로 그리지 못한다.
struct TerminalScreen: Equatable {
    private enum Mode { case text, escape, csi, osc, oscEscape, skipOne }

    private(set) var text = ""
    var exited = false
    private var mode = Mode.text
    private var pendingReturn = false
    private let cap: Int

    init(cap: Int = 100_000) { self.cap = cap }

    mutating func reset() {
        self = TerminalScreen(cap: cap)
    }

    mutating func append(_ chunk: String) {
        for ch in chunk.unicodeScalars { feed(ch) }
        if text.count > cap { text = String(text.suffix(cap)) }
    }

    private mutating func feed(_ ch: Unicode.Scalar) {
        switch mode {
        case .text: plain(ch)
        case .escape:
            switch ch {
            case "[": mode = .csi
            case "]": mode = .osc
            case "(", ")", "*", "+": mode = .skipOne
            default: mode = .text
            }
        case .csi:
            if (0x40...0x7E).contains(ch.value) { mode = .text } // 마지막 글자까지가 한 시퀀스
        case .osc:
            if ch == "\u{7}" { mode = .text } else if ch == "\u{1b}" { mode = .oscEscape }
        case .oscEscape: mode = .text
        case .skipOne: mode = .text
        }
    }

    private mutating func plain(_ ch: Unicode.Scalar) {
        switch ch {
        case "\u{1b}": mode = .escape
        case "\r": pendingReturn = true
        case "\n":
            pendingReturn = false
            text.append("\n")
        case "\u{8}":
            if let last = text.last, last != "\n" { text.removeLast() }
        default:
            if ch.value < 0x20 && ch != "\t" { return } // 그 밖의 제어 문자(벨 등)
            if pendingReturn {
                pendingReturn = false
                if let nl = text.lastIndex(of: "\n") { text.removeSubrange(text.index(after: nl)...) } else { text = "" }
            }
            text.unicodeScalars.append(ch)
        }
    }
}
