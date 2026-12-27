import SwiftUI

/// 채팅 한 개: 목표 띠, 대화, 권한 요청 카드, 입력창. 맥에서 하던 대화가 그대로 실시간으로 보인다.
struct ChatView: View {
    let key: String
    @Environment(GaonModel.self) private var model
    @State private var tail = TailFollow()
    @State private var touch = ScrollTouch()

    var body: some View {
        if let chat = model.chat(key) {
            VStack(spacing: 0) {
                if let goal = model.goals.of(chat) { GoalBar(goal: goal).id(goal.id) }
                conversation(chat)
                if let notice = model.notice {
                    Text(notice).font(.footnote).foregroundStyle(.red).frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 16).padding(.top, 6)
                        .onTapGesture { model.notice = nil }
                        .accessibilityHint("눌러서 닫기")
                }
                Composer(chat: chat) { tail.jump() }.id(chat.id)
            }
            .navigationTitle(chat.name)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar(.hidden, for: .tabBar)
            .toolbar { ToolbarItem(placement: .topBarTrailing) { ModelMenu(chat: chat) } }
            .onAppear { model.markRead(chat) }
            .onChange(of: chat.updatedAt) { model.markRead(chat) }
            .onChange(of: chat.busy) { model.markRead(chat) }
        } else if model.opening.contains(key) {
            ProgressView("맥에서 채팅을 여는 중")
        } else {
            ContentUnavailableView("채팅이 닫혔습니다", systemImage: "bubble.left", description: model.notice.map { Text($0) })
        }
    }

    private func conversation(_ chat: ChatState) -> some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    LazyVStack(alignment: .leading, spacing: 14) {
                        ForEach(chatLines(chat.items)) { line in
                            switch line {
                            case .item(let item): ItemView(item: item)
                            case .tools(let calls): ToolRun(calls: calls, chat: chat)
                            }
                        }
                        ForEach(chat.pending) { p in
                            if let qs = p.questions {
                                QuestionCard(questions: qs) { answers in model.answer(p, allow: answers != nil, answers: answers, in: chat) }
                            } else {
                                PermissionCard(permission: p) { model.answer(p, allow: $0, in: chat) }
                            }
                        }
                        if chat.busy && chat.pending.isEmpty {
                            HStack(spacing: 8) { ProgressView().controlSize(.small); Text("응답 중").font(.footnote).foregroundStyle(.secondary) }
                                .accessibilityElement(children: .combine)
                        }
                    }
                    Color.clear.frame(height: 1).id("end").background { ScrollTouchProbe(touch: touch) }
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 12)
                .onGeometryChange(for: TailFollow.Metrics.self) { g in
                    let f = g.frame(in: .scrollView)
                    return .init(top: f.minY, bottom: f.maxY, height: g.bounds(of: .scrollView)?.height ?? 0)
                } action: { m in
                    if tail.moved(m, byUser: touch.active) { proxy.scrollTo("end", anchor: .bottom) }
                }
            }
            .defaultScrollAnchor(.bottom)
            .scrollDismissesKeyboard(.interactively)
            .overlay {
                if chat.items.isEmpty && chat.pending.isEmpty && !chat.busy {
                    ContentUnavailableView("새 채팅", systemImage: "bubble.left.and.text.bubble.right", description: Text("맥의 이 폴더에서 할 일을 적어 보내세요."))
                }
            }
            .overlay(alignment: .bottomTrailing) {
                if tail.showsJump {
                    Button {
                        tail.jump()
                        proxy.scrollTo("end", anchor: .bottom)
                    } label: {
                        Image(systemName: "arrow.down").font(.body.weight(.semibold)).frame(width: 44, height: 44)
                            .background(.regularMaterial, in: Circle())
                            .overlay { Circle().strokeBorder(Color(.separator)) }
                    }
                    .padding(12)
                    .accessibilityLabel("맨 아래로")
                    .transition(.opacity)
                }
            }
            .animation(.easeOut(duration: 0.15), value: tail.showsJump)
        }
    }
}

/// 사용자가 지금 화면을 밀고 있는지. SwiftUI의 onScrollPhaseChange는 iOS 18부터라 UIScrollView에 직접 묻는다.
@MainActor private final class ScrollTouch {
    weak var view: UIScrollView?
    var active: Bool { view.map { $0.isTracking || $0.isDragging || $0.isDecelerating } ?? false }
}

private struct ScrollTouchProbe: UIViewRepresentable {
    let touch: ScrollTouch

    final class Probe: UIView {
        var touch: ScrollTouch?
        override func didMoveToWindow() {
            super.didMoveToWindow()
            var v = superview
            while let now = v, !(now is UIScrollView) { v = now.superview }
            if let found = v as? UIScrollView { touch?.view = found }
        }
    }
    func makeUIView(context: Context) -> Probe {
        let p = Probe()
        p.touch = touch
        p.isUserInteractionEnabled = false
        return p
    }
    func updateUIView(_ p: Probe, context: Context) {}
}

/// 이 채팅의 에이전트와 모델. 바꾸면 다음 말부터 쓴다.
private struct ModelMenu: View {
    let chat: ChatState
    @Environment(GaonModel.self) private var model

    var body: some View {
        let models = model.models(for: chat)
        if !models.isEmpty {
            let current = models.first { $0.id == chat.model }
            Menu {
                Picker("모델", selection: Binding(get: { chat.model }, set: { model.configure(chat, model: $0, effort: chat.effort) })) {
                    Text("기본 모델").tag(String?.none)
                    ForEach(models) { Text($0.label).tag(Optional($0.id)) }
                }
                if let current, !current.efforts.isEmpty {
                    Picker("추론 강도", selection: Binding(get: { chat.effort }, set: { model.configure(chat, model: current.id, effort: $0) })) {
                        Text("기본 강도").tag(String?.none)
                        ForEach(current.efforts, id: \.self) { Text($0).tag(Optional($0)) }
                    }
                    .pickerStyle(.menu)
                }
            } label: {
                Label(current?.label ?? "모델", systemImage: "slider.horizontal.3").labelStyle(.iconOnly)
            }
            .disabled(model.link != .online)
            .accessibilityLabel("모델: \(current?.label ?? "기본값")")
        }
    }
}

private struct ItemView: View {
    let item: ChatItem

    var body: some View {
        switch item {
        case .user(_, let text, let images):
            VStack(alignment: .trailing, spacing: 4) {
                if images > 0 { Label("사진 \(images)장", systemImage: "photo").font(.footnote).foregroundStyle(.secondary) }
                if !text.isEmpty { Text(text).textSelection(.enabled) }
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 9)
            .background(Color(.secondarySystemBackground), in: RoundedRectangle(cornerRadius: 16))
            .frame(maxWidth: .infinity, alignment: .trailing)
            .padding(.leading, 40)
        case .assistant(_, let text):
            MarkdownView(text: text).equatable()
                .contextMenu { Button("답 전체 복사", systemImage: "doc.on.doc") { UIPasteboard.general.string = text } }
        case .tool:
            EmptyView() // 도구는 묶어서 ToolRun이 그린다.
        case .error(_, let message):
            Label(message, systemImage: "exclamationmark.triangle.fill").font(.footnote).foregroundStyle(.red)
        }
    }
}

struct PermissionCard: View {
    let permission: PendingPermission
    let answer: (Bool) -> Void
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Label {
                Text("\(permission.server.map { "\($0) · " } ?? "")\(permission.tool) 실행 허용?")
            } icon: {
                Image(systemName: "hand.raised.fill").foregroundStyle(.orange)
            }
                .font(.subheadline.weight(.medium))
            if let detail = permission.detail {
                ScrollView {
                    Text(verbatim: detail).font(.footnote.monospaced()).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading)
                }
                .frame(maxHeight: 160)
                .fixedSize(horizontal: false, vertical: true)
                .padding(10)
                .background(.background.opacity(0.6), in: RoundedRectangle(cornerRadius: 8))
            } else {
                Text("맥이 자세한 내용을 보내지 않았습니다. 맥에서 확인하세요.").font(.footnote).foregroundStyle(.secondary)
            }
            HStack {
                Button("거부", role: .destructive) { answer(false) }.buttonStyle(.bordered)
                Button("허용") { answer(true) }.buttonStyle(.borderedProminent)
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(.orange.opacity(0.12), in: RoundedRectangle(cornerRadius: 12))
    }
}

/// 에이전트의 질문. 답하면 질문 → 답 맵을, 건너뛰면 nil을 돌려준다.
struct QuestionCard: View {
    let questions: [Question]
    let done: ([String: String]?) -> Void
    @State private var picked: [Int: [String]] = [:]
    @State private var typed: [Int: String] = [:]

    private func answer(_ i: Int) -> String { joinAnswer(picked[i] ?? [], typed: typed[i] ?? "") }
    private var ready: Bool { questions.indices.allSatisfy { !answer($0).isEmpty } }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            ForEach(Array(questions.enumerated()), id: \.offset) { i, q in
                VStack(alignment: .leading, spacing: 6) {
                    if let h = q.header { Text(h).font(.caption).foregroundStyle(.secondary) }
                    Text(q.question).font(.subheadline.weight(.medium))
                    ForEach(q.options, id: \.label) { o in
                        let on = picked[i]?.contains(o.label) == true
                        Button { toggle(i, o.label, multi: q.multiSelect) } label: {
                            HStack(alignment: .top) {
                                Image(systemName: on ? (q.multiSelect ? "checkmark.square.fill" : "largecircle.fill.circle") : (q.multiSelect ? "square" : "circle"))
                                VStack(alignment: .leading) {
                                    Text(o.label)
                                    if let d = o.description { Text(d).font(.caption).foregroundStyle(.secondary) }
                                }
                                Spacer(minLength: 0)
                            }
                        }
                        .buttonStyle(.plain)
                    }
                    TextField("직접 입력", text: Binding(get: { typed[i] ?? "" }, set: { typed[i] = $0 }))
                        .textFieldStyle(.roundedBorder)
                }
            }
            HStack {
                Button("건너뛰기", role: .destructive) { done(nil) }.buttonStyle(.bordered)
                Button("답하기") {
                    var out: [String: String] = [:]
                    for (i, q) in questions.enumerated() { out[q.question] = answer(i) }
                    done(out)
                }
                .buttonStyle(.borderedProminent).disabled(!ready)
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(.blue.opacity(0.10), in: RoundedRectangle(cornerRadius: 12))
    }

    private func toggle(_ i: Int, _ label: String, multi: Bool) {
        var cur = picked[i] ?? []
        if let at = cur.firstIndex(of: label) { cur.remove(at: at) } else if multi { cur.append(label) } else { cur = [label] }
        picked[i] = cur
    }
}
