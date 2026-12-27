import Foundation

/// 답에 쓰인 마크다운의 한 덩어리. 줄 안의 꾸밈(굵게, 코드, 링크)은 글에 그대로 두고 그릴 때 푼다.
indirect enum MarkdownBlock: Equatable {
    struct Item: Equatable {
        var depth: Int
        /// "•" 또는 "1.".
        var marker: String
        var text: String
        /// 할 일 목록(- [ ])이면 끝났는지.
        var done: Bool?
    }
    enum Align: Equatable { case leading, center, trailing }

    case heading(Int, String)
    case paragraph(String)
    case list([Item])
    case code(language: String, text: String)
    case quote([MarkdownBlock])
    case table(header: [String], align: [Align], rows: [[String]])
    case rule
}

/// 마크다운을 덩어리로 나눈다. 답이 오는 중이라 코드 블록이나 표가 아직 닫히지 않았어도 그때까지를 그린다.
func parseMarkdown(_ source: String) -> [MarkdownBlock] {
    let lines = source.replacingOccurrences(of: "\r\n", with: "\n").split(separator: "\n", omittingEmptySubsequences: false).map(String.init)
    var out: [MarkdownBlock] = []
    var para: [String] = []
    var items: [MarkdownBlock.Item] = []
    var indents: [Int] = []

    func flush() {
        if !para.isEmpty { out.append(.paragraph(para.joined(separator: "\n"))); para = [] }
        if !items.isEmpty { out.append(.list(items)); items = []; indents = [] }
    }

    var i = 0
    while i < lines.count {
        let line = lines[i]
        let trimmed = line.trimmingCharacters(in: .whitespaces)

        if let fence = openFence(trimmed) {
            flush()
            let indent = leading(line)
            var body: [String] = []
            i += 1
            while i < lines.count, !closes(lines[i].trimmingCharacters(in: .whitespaces), fence.mark) {
                body.append(String(lines[i].dropFirst(min(indent, leading(lines[i])))))
                i += 1
            }
            i += 1
            out.append(.code(language: fence.language, text: body.joined(separator: "\n")))
            continue
        }
        if trimmed.isEmpty {
            // 목록 사이의 빈 줄은 목록을 끊지 않는다. 다음 글이 목록이 아니면 그때 끝난다.
            if items.isEmpty { flush() } else if i + 1 < lines.count, listItem(lines[i + 1]) == nil, leading(lines[i + 1]) == 0 { flush() }
            i += 1
            continue
        }
        if let h = heading(trimmed) { flush(); out.append(h); i += 1; continue }
        if isRule(trimmed) { flush(); out.append(.rule); i += 1; continue }
        if trimmed.hasPrefix(">") {
            flush()
            var inner: [String] = []
            while i < lines.count {
                let t = lines[i].trimmingCharacters(in: .whitespaces)
                guard t.hasPrefix(">") else { break }
                inner.append(String(t.dropFirst(t.hasPrefix("> ") ? 2 : 1)))
                i += 1
            }
            out.append(.quote(parseMarkdown(inner.joined(separator: "\n"))))
            continue
        }
        if trimmed.contains("|"), i + 1 < lines.count, let align = tableRule(lines[i + 1]) {
            let header = cells(trimmed)
            if header.count == align.count {
                flush()
                i += 2
                var rows: [[String]] = []
                while i < lines.count, lines[i].contains("|"), !lines[i].trimmingCharacters(in: .whitespaces).isEmpty {
                    let row = cells(lines[i].trimmingCharacters(in: .whitespaces))
                    rows.append((0..<header.count).map { $0 < row.count ? row[$0] : "" })
                    i += 1
                }
                out.append(.table(header: header, align: align, rows: rows))
                continue
            }
        }
        if var item = listItem(line) {
            if !para.isEmpty { flush() }
            let indent = leading(line)
            while let last = indents.last, last > indent { indents.removeLast() }
            if indents.last != indent { indents.append(indent) }
            item.depth = indents.count - 1
            items.append(item)
            i += 1
            continue
        }
        if !items.isEmpty {
            // 들여 쓰거나 바로 이어진 줄은 앞 항목의 글이다.
            items[items.count - 1].text += "\n" + trimmed
        } else {
            para.append(trimmed)
        }
        i += 1
    }
    flush()
    return out
}

private func leading(_ s: String) -> Int { s.prefix { $0 == " " || $0 == "\t" }.reduce(0) { $0 + ($1 == "\t" ? 4 : 1) } }

private func openFence(_ t: String) -> (mark: String, language: String)? {
    guard let c = t.first, c == "`" || c == "~" else { return nil }
    let mark = String(t.prefix { $0 == c })
    let info = t.dropFirst(mark.count).trimmingCharacters(in: .whitespaces)
    guard mark.count >= 3, !(c == "`" && info.contains("`")) else { return nil }
    return (mark, info.split(separator: " ").first.map(String.init) ?? "")
}

private func closes(_ t: String, _ mark: String) -> Bool { t.count >= mark.count && t.allSatisfy { $0 == mark.first } }

private func heading(_ t: String) -> MarkdownBlock? {
    let level = t.prefix { $0 == "#" }.count
    guard (1...6).contains(level), t.dropFirst(level).first == " " else { return nil }
    var text = t.dropFirst(level).trimmingCharacters(in: .whitespaces)
    if let r = text.range(of: #"\s+#+$"#, options: .regularExpression) { text.removeSubrange(r) }
    return .heading(level, text)
}

private func isRule(_ t: String) -> Bool {
    let s = t.filter { $0 != " " }
    guard s.count >= 3, let c = s.first, "-*_".contains(c) else { return false }
    return s.allSatisfy { $0 == c }
}

private func listItem(_ line: String) -> MarkdownBlock.Item? {
    let t = line.drop { $0 == " " || $0 == "\t" }
    var marker = "•"
    var rest: Substring
    if let c = t.first, "-*+".contains(c) {
        rest = t.dropFirst()
    } else {
        let digits = t.prefix { $0.isASCII && $0.isNumber }
        guard (1...9).contains(digits.count) else { return nil }
        rest = t.dropFirst(digits.count)
        guard let p = rest.first, p == "." || p == ")" else { return nil }
        rest = rest.dropFirst()
        marker = "\(digits)."
    }
    guard rest.first == " " || rest.first == "\t" else { return nil }
    var text = rest.trimmingCharacters(in: .whitespaces)
    var done: Bool?
    for (box, value) in [("[ ] ", false), ("[x] ", true), ("[X] ", true)] where text.hasPrefix(box) {
        done = value
        text = String(text.dropFirst(4))
    }
    return .init(depth: 0, marker: marker, text: text, done: done)
}

/// 표의 한 줄을 칸으로 나눈다. `\|`와 코드 안의 |는 글자로 둔다.
private func cells(_ line: String) -> [String] {
    var out: [String] = []
    var cur = ""
    var code = false
    var escaped = false
    for c in line {
        if escaped { cur += c == "|" ? "|" : "\\\(c)"; escaped = false; continue }
        if c == "\\" { escaped = true; continue }
        if c == "`" { code.toggle() }
        if c == "|", !code { out.append(cur); cur = ""; continue }
        cur.append(c)
    }
    if escaped { cur += "\\" }
    out.append(cur)
    out = out.map { $0.trimmingCharacters(in: .whitespaces) }
    if line.hasPrefix("|") { out.removeFirst() }
    if out.last?.isEmpty == true { out.removeLast() }
    return out
}

private func tableRule(_ line: String) -> [MarkdownBlock.Align]? {
    let t = line.trimmingCharacters(in: .whitespaces)
    guard t.contains("-"), t.contains("|") || t.contains(":"), t.allSatisfy({ "|-: ".contains($0) }) else { return nil }
    let parts = cells(t)
    guard !parts.isEmpty, parts.allSatisfy({ $0.range(of: #"^:?-+:?$"#, options: .regularExpression) != nil }) else { return nil }
    return parts.map { $0.hasSuffix(":") ? ($0.hasPrefix(":") ? .center : .trailing) : .leading }
}

/// 줄 안의 꾸밈을 푼다. 웹과 메일 주소만 누를 수 있게 하고, 앱을 여는 주소나 파일 주소는 글자로만 둔다.
func inlineMarkdown(_ text: String) -> AttributedString {
    guard var out = try? AttributedString(markdown: text, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace, failurePolicy: .returnPartiallyParsedIfPossible)) else { return AttributedString(text) }
    for run in out.runs {
        if let link = run.link, !["http", "https", "mailto"].contains(link.scheme?.lowercased() ?? "") { out[run.range].link = nil }
    }
    return out
}
