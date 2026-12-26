import SwiftUI

/// 맥에 열려 있는 워크스페이스와 채팅 목록.
struct HomeView: View {
    @Environment(GaonModel.self) private var model
    @State private var confirmUnpair = false

    var body: some View {
        NavigationStack {
            List {
                ForEach(model.workspaces) { ws in
                    Section {
                        if ws.chats.isEmpty {
                            Text("열린 채팅이 없습니다").foregroundStyle(.secondary)
                        }
                        ForEach(ws.chats) { chat in
                            NavigationLink(value: chat.id) { ChatRow(chat: chat) }
                                .swipeActions { Button("닫기", role: .destructive) { model.closeChat(chat) } }
                        }
                        Button { model.openChat(in: ws) } label: { Label("새 채팅", systemImage: "plus") }
                        if model.terminalAllowed {
                            NavigationLink(value: TerminalRoute(workspaceKey: ws.id)) { Label("터미널", systemImage: "terminal") }
                        }
                    } header: { Text(ws.name) }
                }
            }
            .overlay {
                if model.revoked {
                    ContentUnavailableView {
                        Label("맥에서 연결을 해제했습니다", systemImage: "iphone.slash")
                    } description: {
                        Text("다시 쓰려면 맥의 가온 설정 → 폰에서 QR을 새로 만들어 찍어 주세요.")
                    } actions: {
                        Button("다시 연결하기") { model.unpair() }.buttonStyle(.borderedProminent)
                    }
                } else if model.workspaces.isEmpty {
                    ContentUnavailableView(
                        model.link == .online ? "열린 워크스페이스가 없습니다" : "맥에 연결하는 중",
                        systemImage: model.link == .online ? "folder" : "wifi.slash",
                        description: Text(model.link == .online ? "맥의 가온에서 워크스페이스를 여세요." : "맥에서 가온이 켜져 있어야 합니다.")
                    )
                }
            }
            .navigationTitle("가온")
            .navigationDestination(for: String.self) { ChatView(key: $0) }
            .navigationDestination(for: TerminalRoute.self) { TerminalView(workspaceKey: $0.workspaceKey) }
            .toolbar {
                ToolbarItem(placement: .topBarLeading) { LinkDot(link: model.link) }
                ToolbarItem(placement: .topBarTrailing) {
                    Menu {
                        Button("새로고침") { model.sync() }
                        Button("연결 끊기", role: .destructive) { confirmUnpair = true }
                    } label: { Image(systemName: "ellipsis.circle") }
                }
            }
            .refreshable { model.sync() }
            .confirmationDialog("이 맥과의 연결을 끊을까요?", isPresented: $confirmUnpair, titleVisibility: .visible) {
                Button("연결 끊기", role: .destructive) { model.unpair() }
            } message: { Text("다시 쓰려면 맥에서 QR을 새로 만들어 찍어야 합니다.") }
        }
    }
}

private struct ChatRow: View {
    let chat: ChatState
    var body: some View {
        HStack {
            VStack(alignment: .leading, spacing: 2) {
                Text(chat.chatId).font(.body)
                Text(preview).font(.footnote).foregroundStyle(.secondary).lineLimit(1)
            }
            Spacer()
            if !chat.pending.isEmpty { Image(systemName: "hand.raised.fill").foregroundStyle(.orange) }
            else if chat.busy { ProgressView() }
        }
    }
    private var preview: String {
        for item in chat.items.reversed() {
            switch item {
            case .assistant(_, let t), .user(_, let t): return t
            default: continue
            }
        }
        return "대화 없음"
    }
}

struct LinkDot: View {
    let link: GaonModel.Link
    var body: some View {
        Circle()
            .fill(link == .online ? .green : link == .connecting ? .orange : .gray)
            .frame(width: 10, height: 10)
            .accessibilityLabel(link == .online ? "연결됨" : link == .connecting ? "연결 중" : "끊김")
    }
}
