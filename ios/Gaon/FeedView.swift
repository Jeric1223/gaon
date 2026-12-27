import SwiftUI

/// 지금 볼 것: 답이 필요한 요청을 맨 위에 모아 그 자리에서 답하고, 그 아래에 진행 중과 최근 완료를 둔다.
struct FeedView: View {
    @Environment(GaonModel.self) private var model

    var body: some View {
        let feed = Feed(model.workspaces, goals: model.goals)
        let failed = model.outbox.failed
        NavigationStack {
            List {
                if feed.waiting > 0 {
                    Section("답이 필요함") {
                        ForEach(feed.questions) { q in GoalRow(ask: q) }
                        ForEach(feed.asks) { ask in AskRow(ask: ask) }
                    }
                }
                if !failed.isEmpty {
                    Section("보내지 못한 메시지") { ForEach(failed) { OutboxRow(item: $0) } }
                }
                rows("진행 중", feed.working)
                rows("최근 완료", feed.recent)
            }
            .animation(.default, value: feed.questions.map(\.id) + feed.asks.map(\.id))
            .overlay {
                if feed.isEmpty && failed.isEmpty { EmptyState(title: "아직 볼 것이 없습니다", icon: "tray", text: "채팅이 답을 기다리거나 일을 마치면 여기에 모입니다.") }
            }
            .statusBanner()
            .navigationTitle("피드")
            .gaonDestinations()
            .toolbar { ToolbarItem(placement: .topBarTrailing) { LinkDot(link: model.link) } }
            .refreshable { model.refresh() }
        }
    }

    @ViewBuilder private func rows(_ title: String, _ chats: [FeedChat]) -> some View {
        if !chats.isEmpty {
            Section(title) {
                ForEach(chats) { c in NavigationLink(value: c.id) { ChatRow(chat: c.chat, workspace: c.workspace) } }
            }
        }
    }
}

/// 들어가지 못한 메시지. 채팅이 목록에 없어도 여기에는 남는다.
private struct OutboxRow: View {
    @Environment(GaonModel.self) private var model
    let item: OutboxItem

    var body: some View {
        VStack(alignment: .leading, spacing: Space.m) {
            if let chat = model.chat(of: item) { NavigationLink(value: chat.id) { title } } else { title }
            OutboxActions(item: item)
        }
        .padding(.vertical, Space.xs)
    }

    private var title: some View {
        VStack(alignment: .leading, spacing: Space.xxs) {
            Text(item.message.text.isEmpty ? "사진 \(item.message.images.count)장" : item.message.text).lineLimit(3)
            Text(item.chatName).font(.caption).foregroundStyle(.secondary).lineLimit(1)
            if let why = item.reason { Text(why).font(.footnote).foregroundStyle(Tone.danger) }
        }
        .accessibilityElement(children: .combine)
    }
}

/// 목표의 비서가 묻는 질문. 그 자리에서 답한다.
private struct GoalRow: View {
    let ask: FeedQuestion

    var body: some View {
        VStack(alignment: .leading, spacing: Space.m) {
            if let chat = ask.chat { NavigationLink(value: chat.id) { title } } else { title }
            GoalAnswer(goal: ask.goal)
        }
        .padding(.vertical, Space.xs)
    }

    private var title: some View {
        VStack(alignment: .leading, spacing: Space.xxs) {
            Text("목표: \(ask.goal.goal.text)").font(.headline).lineLimit(2)
            if !ask.workspace.isEmpty { Text(ask.workspace).font(.caption).foregroundStyle(.secondary) }
        }
    }
}

private struct AskRow: View {
    @Environment(GaonModel.self) private var model
    let ask: FeedAsk

    var body: some View {
        VStack(alignment: .leading, spacing: Space.m) {
            NavigationLink(value: ask.chat.id) {
                VStack(alignment: .leading, spacing: Space.xxs) {
                    Text(ask.chat.name).font(.headline).lineLimit(1)
                    Text(ask.workspace).font(.caption).foregroundStyle(.secondary)
                }
            }
            if let qs = ask.permission.questions {
                QuestionCard(questions: qs) { model.answer(ask.permission, allow: $0 != nil, answers: $0, in: ask.chat) }
            } else {
                PermissionCard(permission: ask.permission) { model.answer(ask.permission, allow: $0, in: ask.chat) }
            }
        }
        .padding(.vertical, Space.xs)
        // 목록의 한 줄에 버튼이 여럿이면, 줄을 누를 때 모두 눌리지 않게 버튼 모양을 따로 정해야 한다(카드가 정한다).
        .disabled(model.link != .online)
    }
}

struct LinkDot: View {
    let link: GaonModel.Link
    var body: some View {
        Circle()
            .fill(link == .online ? Tone.ok : link == .connecting ? Tone.attention : Tone.idle)
            .frame(width: Size.dot, height: Size.dot)
            .accessibilityLabel(link == .online ? "연결됨" : link == .connecting ? "연결 중" : "끊김")
    }
}
