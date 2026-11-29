import SwiftUI

struct TerminalRoute: Hashable { let workspaceKey: String }

/// 맥의 워크스페이스 폴더에서 셸을 쓴다. 글자만 그리는 간이 화면이라 vim·top 같은 전체 화면 프로그램은 깨진다.
struct TerminalView: View {
    let workspaceKey: String
    @Environment(GaonModel.self) private var model
    @State private var line = ""

    var body: some View {
        if let ws = model.workspaceState(workspaceKey), model.terminalAllowed {
            VStack(spacing: 0) {
                ScrollViewReader { proxy in
                    ScrollView {
                        Text(model.terminals[GaonModel.termId(ws)]?.text ?? "")
                            .font(.system(.footnote, design: .monospaced))
                            .textSelection(.enabled)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(10)
                        Color.clear.frame(height: 1).id("end")
                    }
                    .background(Color.black.opacity(0.9))
                    .foregroundStyle(.green)
                    .onChange(of: model.terminals[GaonModel.termId(ws)]?.text) { proxy.scrollTo("end") }
                }
                keys(ws)
                HStack(spacing: 8) {
                    TextField("명령", text: $line)
                        .font(.system(.body, design: .monospaced))
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .onSubmit { submit(ws) }
                        .padding(10)
                        .background(.quaternary, in: RoundedRectangle(cornerRadius: 10))
                    Button { submit(ws) } label: { Image(systemName: "return").font(.system(size: 22)) }
                        .accessibilityLabel("실행")
                }
                .padding(.horizontal, 12).padding(.vertical, 8)
            }
            .navigationTitle("터미널")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("종료", role: .destructive) { model.closeTerminal(in: ws) }
                }
            }
            .onAppear { model.openTerminal(in: ws) }
        } else {
            ContentUnavailableView("터미널을 쓸 수 없습니다", systemImage: "terminal",
                                   description: Text("맥에서 \"터미널 허용\"을 켜고 새 링크로 다시 연결하세요."))
        }
    }

    private func submit(_ ws: WorkspaceState) {
        model.terminalInput(line + "\r", in: ws)
        line = ""
    }

    private func keys(_ ws: WorkspaceState) -> some View {
        let all: [(String, String)] = [("Ctrl-C", "\u{3}"), ("Tab", "\t"), ("Esc", "\u{1b}"), ("↑", "\u{1b}[A"), ("↓", "\u{1b}[B"), ("←", "\u{1b}[D"), ("→", "\u{1b}[C")]
        return ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 6) {
                ForEach(all, id: \.0) { k in
                    Button(k.0) { model.terminalInput(k.1, in: ws) }.buttonStyle(.bordered).font(.footnote)
                }
            }
            .padding(.horizontal, 12).padding(.vertical, 6)
        }
    }
}
