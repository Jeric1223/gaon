import SwiftUI

struct ChangesRoute: Hashable { let workspaceKey: String }

/// 워크스페이스에서 바뀐 파일. 읽기만 한다(고치기·되돌리기·커밋은 맥에서).
struct ChangesView: View {
    let workspaceKey: String
    @Environment(GaonModel.self) private var model

    var body: some View {
        if let ws = model.workspaceState(workspaceKey), model.changesAllowed {
            let list = model.changes[ws.id]
            List {
                if let list, !list.files.isEmpty {
                    Section {
                        ForEach(list.files) { file in
                            NavigationLink(value: DiffRoute(workspaceKey: ws.id, file: file.path)) { ChangedFileRow(file: file) }
                        }
                    } header: {
                        Text("\(list.branch.isEmpty ? "가지 없음" : list.branch) · 파일 \(list.files.count)개").textCase(nil)
                    } footer: {
                        if list.truncated { Text("바뀐 파일이 많아 일부만 보입니다. 전부는 맥에서 보세요.") }
                    }
                }
            }
            .overlay {
                if let list {
                    if !list.repo { ContentUnavailableView("git 저장소가 아닙니다", systemImage: "folder", description: Text("이 폴더에는 비교할 기록이 없습니다.")) }
                    else if list.files.isEmpty { ContentUnavailableView("바뀐 파일이 없습니다", systemImage: "checkmark.circle", description: Text("마지막 커밋과 같습니다.")) }
                } else if model.link == .online {
                    ProgressView("바뀐 파일을 찾는 중")
                } else {
                    ContentUnavailableView("맥과 끊겼습니다", systemImage: "wifi.slash", description: Text("다시 붙으면 바뀐 파일을 보입니다."))
                }
            }
            .navigationTitle("변경")
            .navigationBarTitleDisplayMode(.inline)
            .refreshable { model.askChanges(ws) }
            .onAppear { model.askChanges(ws) }
            .onChange(of: model.link) { if model.link == .online { model.askChanges(ws) } }
            // 에이전트가 일을 마치면 파일이 바뀌었을 수 있다.
            .onChange(of: ws.chats.contains { $0.busy }) { _, busy in if !busy { model.askChanges(ws) } }
        } else {
            ChangesOff()
        }
    }
}

struct DiffRoute: Hashable {
    let workspaceKey: String
    let file: String
}

private struct ChangesOff: View {
    var body: some View {
        ContentUnavailableView("변경 보기가 꺼져 있습니다", systemImage: "eye.slash", description: Text("맥의 가온 설정 → 폰에서 이 폰의 \"변경 보기 허용\"을 켜세요."))
    }
}

private struct ChangedFileRow: View {
    let file: ChangedFile

    var body: some View {
        HStack(spacing: 12) {
            Image(systemName: file.kind.icon).foregroundStyle(file.kind.tint).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(file.name).lineLimit(1).truncationMode(.middle)
                if !file.folder.isEmpty { Text(file.folder).font(.caption).foregroundStyle(.secondary).lineLimit(1).truncationMode(.head) }
            }
            Spacer(minLength: 8)
            Text(file.kind.label).font(.caption).foregroundStyle(.secondary)
        }
        .accessibilityElement(children: .combine)
    }
}

extension ChangedFile.Kind {
    var label: String {
        switch self {
        case .added: "새 파일"
        case .modified: "고침"
        case .deleted: "지움"
        case .renamed: "이름 바꿈"
        case .conflict: "충돌"
        }
    }

    var icon: String {
        switch self {
        case .added: "plus.square"
        case .modified: "pencil"
        case .deleted: "minus.square"
        case .renamed: "arrow.right.square"
        case .conflict: "exclamationmark.triangle"
        }
    }

    var tint: Color {
        switch self {
        case .added: .green
        case .modified: .blue
        case .deleted: .red
        case .renamed: .purple
        case .conflict: .orange
        }
    }
}

/// 파일 하나의 diff. 긴 줄은 접어서 다 보인다.
struct DiffView: View {
    let route: DiffRoute
    @Environment(GaonModel.self) private var model

    var body: some View {
        if let ws = model.workspaceState(route.workspaceKey), model.changesAllowed {
            let answer = model.diffs[GaonModel.diffKey(ws, route.file)]
            Group {
                if let diff = answer?.diff { DiffLines(diff: diff) }
                else if let answer {
                    ContentUnavailableView(answer.error == nil ? "보여 줄 글이 없습니다" : "변경을 볼 수 없습니다", systemImage: "doc", description: Text(answer.error ?? "이미지 같은 파일이거나 내용은 그대로입니다."))
                } else if model.link == .online {
                    ProgressView("변경을 읽는 중").frame(maxWidth: .infinity, maxHeight: .infinity)
                } else {
                    ContentUnavailableView("맥과 끊겼습니다", systemImage: "wifi.slash", description: Text("다시 붙으면 변경을 보입니다."))
                }
            }
            .navigationTitle(route.file.split(separator: "/").last.map(String.init) ?? route.file)
            .navigationBarTitleDisplayMode(.inline)
            .onAppear { model.askDiff(ws, route.file) }
            .onChange(of: model.link) { if model.link == .online { model.askDiff(ws, route.file) } }
        } else {
            ChangesOff()
        }
    }
}

private struct DiffLines: View {
    let diff: FileDiff

    var body: some View {
        let rows = diffRows(diff)
        // 줄 번호 칸은 가장 긴 번호에 맞춘다.
        let widest = String(repeating: "0", count: String(rows.compactMap(\.number).max() ?? 0).count)
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 0) {
                HStack(spacing: 10) {
                    Text("+\(diff.added)").foregroundStyle(.green)
                    Text("−\(diff.removed)").foregroundStyle(.red)
                    if diff.created == true { Text("새 파일").foregroundStyle(.secondary) }
                }
                .font(.footnote.monospacedDigit().weight(.semibold))
                .padding(.horizontal, 12).padding(.vertical, 8)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel("더한 줄 \(diff.added), 지운 줄 \(diff.removed)")
                ForEach(rows) { DiffRowView(row: $0, widest: widest) }
                if diff.truncated == true {
                    Text("변경이 길어 앞부분만 보입니다. 전부는 맥에서 보세요.").font(.footnote).foregroundStyle(.secondary).padding(12)
                }
            }
        }
    }
}

private struct DiffRowView: View {
    let row: DiffRow
    let widest: String

    var body: some View {
        if row.gap {
            Text("⋯").frame(maxWidth: .infinity).foregroundStyle(.secondary).background(.quaternary.opacity(0.5)).accessibilityLabel("바뀌지 않은 줄 건너뜀")
        } else {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                ZStack(alignment: .trailing) {
                    Text(widest).hidden()
                    Text(row.number.map(String.init) ?? "")
                }
                .foregroundStyle(.secondary)
                Text(row.kind == .add ? "+" : row.kind == .del ? "−" : " ").foregroundStyle(row.kind == .add ? .green : .red)
                Text(row.text.isEmpty ? " " : row.text).frame(maxWidth: .infinity, alignment: .leading).textSelection(.enabled)
            }
            .font(.caption.monospaced())
            .padding(.horizontal, 8).padding(.vertical, 1)
            .background(row.kind == .add ? Color.green.opacity(0.14) : row.kind == .del ? Color.red.opacity(0.14) : .clear)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("\(row.kind == .add ? "더함" : row.kind == .del ? "지움" : "그대로") \(row.number ?? 0)줄, \(row.text)")
        }
    }
}
