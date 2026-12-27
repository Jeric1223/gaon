import SwiftUI

/// 맥과 연결된 뒤의 첫 화면: 피드·채팅·사용량·설정.
struct HomeView: View {
    enum Tab { case feed, chats, usage, settings }

    @Environment(GaonModel.self) private var model
    @State private var tab = Tab.feed

    var body: some View {
        let waiting = Feed(model.workspaces, goals: model.goals).waiting
        TabView(selection: $tab) {
            FeedView()
                .tabItem { Label("피드", systemImage: "tray.full") }
                .badge(waiting + model.outbox.failed.count)
                .tag(Tab.feed)
            ChatsView().tabItem { Label("채팅", systemImage: "bubble.left.and.bubble.right") }.tag(Tab.chats)
            UsageView().tabItem { Label("사용량", systemImage: "gauge.with.dots.needle.33percent") }.tag(Tab.usage)
            SettingsView().tabItem { Label("설정", systemImage: "gearshape") }.tag(Tab.settings)
        }
        // 새로 답을 기다리는 것이 생겼을 때, 맥이 거절했을 때, 다시 붙었을 때.
        .sensoryFeedback(.warning, trigger: waiting) { $1 > $0 }
        .sensoryFeedback(.error, trigger: model.notice) { $1 != nil }
        .sensoryFeedback(.error, trigger: model.outbox.failed.count) { $1 > $0 }
        .sensoryFeedback(.success, trigger: model.reconnects)
        .onChange(of: model.cut) { _, cut in AccessibilityNotification.Announcement(cut ? "맥과 끊겼습니다. 다시 붙는 중입니다." : "맥에 다시 붙었습니다.").post() }
        .onChange(of: model.notice) { if let n = model.notice { AccessibilityNotification.Announcement(n).post() } }
    }
}

/// 채팅 한 줄: 상태 점, 이름, 마지막 메시지, 지난 시간. 피드에서는 어느 워크스페이스인지도 보인다.
struct ChatRow: View {
    @Environment(GaonModel.self) private var model
    @Environment(\.dynamicTypeSize) private var type
    let chat: ChatState
    var workspace: String?

    var body: some View {
        let unread = model.isUnread(chat)
        AdaptiveStack(alignment: .firstTextBaseline) {
            HStack(alignment: .firstTextBaseline, spacing: Space.m) {
                dot(unread).frame(minWidth: Size.icon)
                VStack(alignment: .leading, spacing: Space.xxs) {
                    Text(chat.name).fontWeight(unread ? .semibold : .regular).lineLimit(type.isAccessibilitySize ? 3 : 1)
                    if let line = chat.preview { Text(line).font(.subheadline).foregroundStyle(.secondary).lineLimit(2) }
                    if let workspace { Text(workspace).font(.caption).foregroundStyle(.secondary) }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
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
            Image(systemName: "hand.raised.fill").font(.caption).foregroundStyle(Tone.attention).accessibilityLabel("답이 필요함")
        } else if chat.busy {
            ProgressView().controlSize(.mini).accessibilityLabel("응답 중")
        } else if unread {
            Circle().fill(.tint).frame(width: Size.dot, height: Size.dot).accessibilityLabel("안 읽음")
        } else {
            Color.clear.frame(width: Size.dot, height: Size.dot).accessibilityHidden(true)
        }
    }
}
