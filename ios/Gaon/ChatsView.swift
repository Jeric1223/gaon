import SwiftUI

/// 맥에 열려 있는 채팅을 워크스페이스별로 묶어 보인다.
struct ChatsView: View {
    @Environment(GaonModel.self) private var model
    @State private var query = ""
    @State private var path = NavigationPath()
    @State private var creating: NewChat?

    private struct NewChat: Identifiable { let id = UUID(); var workspaceKey: String? }

    var body: some View {
        let shown = search(model.workspaces, query)
        let searching = !query.trimmingCharacters(in: .whitespaces).isEmpty
        NavigationStack(path: $path) {
            List {
                ForEach(shown) { ws in
                    Section(ws.plain ? "일반 채팅" : ws.name) {
                        if ws.chats.isEmpty { Text("열린 채팅이 없습니다").foregroundStyle(.secondary) }
                        ForEach(ws.chats) { chat in
                            NavigationLink(value: chat.id) { ChatRow(chat: chat) }
                                .swipeActions { Button("닫기", role: .destructive) { model.closeChat(chat) } }
                        }
                        if !searching {
                            Button { creating = NewChat(workspaceKey: ws.id) } label: { Label("새 채팅", systemImage: "plus") }
                            if model.terminalAllowed {
                                NavigationLink(value: TerminalRoute(workspaceKey: ws.id)) { Label("터미널", systemImage: "terminal") }
                            }
                            if model.changesAllowed, !ws.plain {
                                NavigationLink(value: ChangesRoute(workspaceKey: ws.id)) { Label("변경 보기", systemImage: "plus.forwardslash.minus") }
                            }
                        }
                    }
                }
            }
            .overlay {
                if model.workspaces.isEmpty { EmptyState(title: "열린 워크스페이스가 없습니다", icon: "folder", text: "맥의 가온에서 워크스페이스를 여세요.") }
                else if shown.isEmpty { ContentUnavailableView.search(text: query) }
            }
            .navigationTitle("채팅")
            .searchable(text: $query, prompt: "이름이나 내용 찾기")
            .navigationDestination(for: String.self) { ChatView(key: $0) }
            .navigationDestination(for: TerminalRoute.self) { TerminalView(workspaceKey: $0.workspaceKey) }
            .navigationDestination(for: ChangesRoute.self) { ChangesView(workspaceKey: $0.workspaceKey) }
            .navigationDestination(for: DiffRoute.self) { DiffView(route: $0) }
            .toolbar {
                ToolbarItem(placement: .topBarLeading) { LinkDot(link: model.link) }
                ToolbarItem(placement: .topBarTrailing) {
                    Button { creating = NewChat() } label: { Label("새 채팅", systemImage: "square.and.pencil") }
                        .disabled(model.workspaces.isEmpty || model.link != .online)
                }
            }
            .sheet(item: $creating) { n in NewChatView(workspaceKey: n.workspaceKey) { path.append($0) } }
            .refreshable { model.sync() }
        }
    }
}
