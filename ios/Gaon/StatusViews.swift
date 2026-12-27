import SwiftUI

extension View {
    /// 맥과 끊겼거나 맥이 명령을 거절했을 때 화면 위에 띠로 알린다. 아래 내용은 그대로 남는다.
    func statusBanner() -> some View { modifier(StatusBanner()) }

    /// 피드와 채팅 탭에서 옮겨 갈 수 있는 화면.
    func gaonDestinations() -> some View {
        navigationDestination(for: String.self) { ChatView(key: $0) }
            .navigationDestination(for: TerminalRoute.self) { TerminalView(workspaceKey: $0.workspaceKey) }
            .navigationDestination(for: ChangesRoute.self) { ChangesView(route: $0) }
            .navigationDestination(for: DiffRoute.self) { DiffView(route: $0) }
    }
}

private struct StatusBanner: ViewModifier {
    @Environment(GaonModel.self) private var model

    func body(content: Content) -> some View {
        content.safeAreaInset(edge: .top, spacing: 0) {
            VStack(spacing: 0) {
                if model.cut { offline }
                if let notice = model.notice { problem(notice) }
            }
            .animation(.default, value: model.cut)
            .animation(.default, value: model.notice)
        }
    }

    private var offline: some View {
        row(Tone.attention) {
            AdaptiveStack {
                Label {
                    VStack(alignment: .leading, spacing: 0) {
                        Text("맥과 끊겼습니다. 다시 붙는 중").font(Face.cardTitle)
                        if let at = model.heardAt { Text("\(at.formatted(date: .omitted, time: .shortened))까지 받은 내용입니다").font(.caption).foregroundStyle(.secondary) }
                    }
                } icon: { Image(systemName: "wifi.slash").foregroundStyle(Tone.attention) }
                    .accessibilityElement(children: .combine)
                    .frame(maxWidth: .infinity, alignment: .leading)
                Button("지금 다시 시도") { model.retry() }.font(.footnote).buttonStyle(.bordered)
            }
        }
    }

    private func problem(_ text: String) -> some View {
        row(Tone.danger) {
            HStack(spacing: Space.m) {
                Label { Text(text).font(.footnote) } icon: { Image(systemName: "exclamationmark.triangle.fill").foregroundStyle(Tone.danger) }
                    .frame(maxWidth: .infinity, alignment: .leading)
                Button { model.notice = nil } label: { Image(systemName: "xmark").font(.footnote).iconTap() }
                    .buttonStyle(.borderless)
                    .accessibilityLabel("알림 닫기")
            }
        }
    }

    private func row(_ tone: Color, @ViewBuilder _ content: () -> some View) -> some View {
        content()
            .padding(.horizontal, Space.xl).padding(.vertical, Space.s)
            // 바탕이 위로 번져 화면 제목을 덮지 않게 띠 안에만 칠한다.
            .background(Tone.fill(tone), ignoresSafeAreaEdges: [])
            .background(.background, ignoresSafeAreaEdges: [])
            .overlay(alignment: .bottom) { Divider() }
            .transition(.opacity)
    }
}

/// 보일 것이 없을 때: 해제됨, 맥에 닿지 않음, 연결 중, 정말 비어 있음을 구분한다.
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
                Text("다시 쓰려면 맥의 가온 설정 → 폰에서 QR을 새로 만들어 찍어 주세요.\(model.outbox.items.isEmpty ? "" : " 다시 연결하면 보내지 못한 메시지 \(model.outbox.items.count)개는 지워집니다.")")
            } actions: {
                Button("다시 연결하기") { model.unpair() }.buttonStyle(.borderedProminent)
            }
        } else if model.link != .online, model.unreachable {
            ContentUnavailableView {
                Label("맥에 닿지 않습니다", systemImage: "wifi.exclamationmark")
            } description: {
                Text("맥에서 가온이 켜져 있는지, 같은 Wi-Fi 또는 Tailscale인지 확인하세요. 저절로 계속 시도합니다.")
            } actions: {
                Button("지금 다시 시도") { model.retry() }.buttonStyle(.borderedProminent)
            }
        } else if model.link != .online {
            Loading("맥에 연결하는 중")
        } else {
            ContentUnavailableView(title, systemImage: icon, description: Text(text))
        }
    }
}

/// 불러오는 중. 화면 가운데에 둔다.
struct Loading: View {
    let text: String
    init(_ text: String) { self.text = text }
    var body: some View { ProgressView(text).frame(maxWidth: .infinity, maxHeight: .infinity) }
}

/// 맥이 거절했거나 읽지 못했다. 이유를 그대로 보이고 다시 물을 수 있게 한다.
struct Failed: View {
    let title: String
    let reason: String
    let retry: () -> Void
    var body: some View {
        ContentUnavailableView {
            Label(title, systemImage: "exclamationmark.triangle")
        } description: { Text(reason) } actions: { Button("다시 시도", action: retry).buttonStyle(.borderedProminent) }
    }
}

/// 들어가지 못한 메시지에 할 수 있는 일. 채팅과 피드가 같이 쓴다.
struct OutboxActions: View {
    let item: OutboxItem
    @Environment(GaonModel.self) private var model
    @State private var tries = 0

    var body: some View {
        let chat = model.chat(of: item)
        VStack(alignment: .leading, spacing: Space.s) {
            AdaptiveStack {
                if chat != nil {
                    Button("다시 보내기") { tries += 1; model.resend(item) }
                        .buttonStyle(.borderedProminent)
                        .disabled(model.link != .online || chat?.busy == true)
                }
                Button("복사") { UIPasteboard.general.string = item.message.text }.buttonStyle(.bordered).disabled(item.message.text.isEmpty)
                Button("지우기", role: .destructive) { model.discard(item) }.buttonStyle(.bordered).tint(Tone.danger)
            }
            .controlSize(.small)
            if let why = blocked(chat) { Text(why).font(.caption).foregroundStyle(.secondary) }
        }
        .sensoryFeedback(.impact(weight: .light), trigger: tries)
    }

    private func blocked(_ chat: ChatState?) -> String? {
        if model.link != .online { return "맥에 다시 붙으면 보낼 수 있습니다" }
        if chat == nil { return "이 채팅이 맥에 열려 있지 않습니다. 맥에서 열면 다시 보낼 수 있습니다" }
        return chat?.busy == true ? "지금 응답이 끝나면 보낼 수 있습니다" : nil
    }
}
