import Foundation

/// 맥의 git이 바뀌었다고 한 파일. xy는 git status의 두 글자.
struct ChangedFile: Decodable, Equatable, Identifiable {
    enum Kind: Equatable { case added, modified, deleted, renamed, conflict }

    var path: String
    var xy: String
    var id: String { path }

    var name: String { path.split(separator: "/").last.map(String.init) ?? path }
    var folder: String { path.split(separator: "/").dropLast().joined(separator: "/") }

    var kind: Kind {
        if ["DD", "AU", "UD", "UA", "DU", "AA", "UU"].contains(xy) { return .conflict }
        if xy == "??" || xy.contains("A") { return .added }
        if xy.contains("D") { return .deleted }
        if xy.contains("R") || xy.contains("C") { return .renamed }
        return .modified
    }
}

struct DiffLine: Decodable, Equatable {
    enum Kind: String, Decodable { case add, del, ctx }
    var kind: Kind
    var text: String
}

struct DiffHunk: Decodable, Equatable {
    var oldStart: Int
    var newStart: Int
    var lines: [DiffLine]
}

struct FileDiff: Decodable, Equatable {
    var added: Int
    var removed: Int
    var hunks: [DiffHunk]
    var created: Bool?
    var truncated: Bool?
}

/// 워크스페이스 하나의 변경 목록.
struct ChangeList: Equatable {
    var repo: Bool
    var branch: String
    var files: [ChangedFile]
    var truncated: Bool
}

/// 파일 하나를 물어 받은 답. diff가 없으면 글로 보여 줄 변경이 없다.
struct DiffAnswer: Equatable {
    var diff: FileDiff?
    var error: String?
}

/// 화면에 그릴 한 줄. 줄 번호는 지운 줄이면 예전 파일, 아니면 지금 파일의 것이다.
struct DiffRow: Identifiable, Equatable {
    var id: Int
    var number: Int?
    var kind: DiffLine.Kind
    var text: String
    /// 덩어리 사이의 건너뛴 자리.
    var gap = false
}

func diffRows(_ diff: FileDiff) -> [DiffRow] {
    var out: [DiffRow] = []
    for hunk in diff.hunks {
        if !out.isEmpty { out.append(DiffRow(id: out.count, number: nil, kind: .ctx, text: "", gap: true)) }
        var old = hunk.oldStart, new = hunk.newStart
        for line in hunk.lines {
            out.append(DiffRow(id: out.count, number: line.kind == .del ? old : new, kind: line.kind, text: line.text))
            if line.kind != .add { old += 1 }
            if line.kind != .del { new += 1 }
        }
    }
    return out
}
