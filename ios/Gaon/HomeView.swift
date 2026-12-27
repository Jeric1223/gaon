import SwiftUI

/// 맥과 연결된 뒤의 첫 화면: 피드·채팅·사용량·설정.
struct HomeView: View {
    enum Tab { case feed, chats, usage, settings }

    @Environment(GaonModel.self) private var model
    @State private var tab = Tab.feed

    var body: some View {
        TabView(selection: $tab) {
            FeedView()
                .tabItem { Label("피드", systemImage: "tray.full") }
                .badge(Feed(model.workspaces, goals: model.goals).waiting)
                .tag(Tab.feed)
            ChatsView().tabItem { Label("채팅", systemImage: "bubble.left.and.bubble.right") }.tag(Tab.chats)
            UsageView().tabItem { Label("사용량", systemImage: "gauge.with.dots.needle.33percent") }.tag(Tab.usage)
            SettingsView().tabItem { Label("설정", systemImage: "gearshape") }.tag(Tab.settings)
        }
    }
}

/// 보일 것이 없을 때: 해제됨, 연결 중, 정말 비어 있음을 구분한다.
struct EmptyState: View {
    @Environment(GaonModel.self) private var model
    let title: String
    let icon: String
    let text: String

    var body: some View {
        if model.revoked {
            ContentUnavailableView {
                Label("맥에서 연결을 해제했습니다", systemImage: "iphone.slash")
            } description: {
                Text("다시 쓰려면 맥의 가온 설정 → 폰에서 QR을 새로 만들어 찍어 주세요.")
            } actions: {
                Button("다시 연결하기") { model.unpair() }.buttonStyle(.borderedProminent)
            }
        } else if model.link != .online {
            ContentUnavailableView("맥에 연결하는 중", systemImage: "wifi.slash", description: Text("맥에서 가온이 켜져 있어야 합니다."))
        } else {
            ContentUnavailableView(title, systemImage: icon, description: Text(text))
        }
    }
}

/// 채팅 한 줄: 상태 점, 이름, 마지막 메시지, 지난 시간. 피드에서는 어느 워크스페이스인지도 보인다.
struct ChatRow: View {
    @Environment(GaonModel.self) private var model
    let chat: ChatState
    var workspace: String?

    var body: some View {
        let unread = model.isUnread(chat)
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            dot(unread).frame(width: 14)
            VStack(alignment: .leading, spacing: 3) {
                Text(chat.name).fontWeight(unread ? .semibold : .regular).lineLimit(1)
                if let line = chat.preview { Text(line).font(.subheadline).foregroundStyle(.secondary).lineLimit(2) }
                if let workspace { Text(workspace).font(.caption).foregroundStyle(.secondary) }
            }
            Spacer(minLength: 8)
            if let at = chat.updatedAt {
                // 1분마다 다시 그려 지난 시간이 멈춰 있지 않게 한다.
                TimelineView(.periodic(from: .now, by: 60)) { t in
                    Text(ago(at, now: t.date.timeIntervalSince1970 * 1000)).font(.caption).foregroundStyle(.secondary)
                }
            }
        }
        .accessibilityElement(children: .combine)
    }

    @ViewBuilder private func dot(_ unread: Bool) -> some View {
        if !chat.pending.isEmpty {
            Image(systemName: "hand.raised.fill").font(.caption).foregroundStyle(.orange).accessibilityLabel("답이 필요함")
        } else if chat.busy {
            ProgressView().controlSize(.mini).accessibilityLabel("응답 중")
        } else if unread {
            Circle().fill(.tint).frame(width: 9, height: 9).accessibilityLabel("안 읽음")
        } else {
            Color.clear.frame(width: 9, height: 9).accessibilityHidden(true)
        }
    }
}
