import SwiftUI

/// 채팅 한 개: 목표 띠, 대화, 권한 요청 카드, 입력창. 맥에서 하던 대화가 그대로 실시간으로 보인다.
struct ChatView: View {
    let key: String
    @Environment(GaonModel.self) private var model
    @State private var tail = TailFollow()
    @State private var touch = ScrollTouch()
    /// 열려 있는 목표 시작 화면의 처음 글.
    @State private var goalText: GoalText?
    /// "전체 허용"은 한 번 더 묻고 바꾼다.
    @State private var askingBypass = false

    var body: some View {
        if let chat = model.chat(key) {
            VStack(spacing: 0) {
                if let goal = model.goals.of(chat) { GoalBar(goal: goal).id(goal.id) }
                conversation(chat)
                Composer(chat: chat, startGoal: { goalText = GoalText(text: $0) }) { tail.jump() }.id(chat.stableKey) // 맥을 다시 켜 연결 id만 바뀌면 키보드를 내리지 않는다.
            }
            .statusBanner()
            .navigationTitle(chat.name)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar(.hidden, for: .tabBar)
            .toolbar {
                ToolbarItemGroup(placement: .topBarTrailing) {
                    if model.changesAllowed, let ws = model.workspaces.first(where: { $0.connId == chat.connId && $0.workspaceId == chat.workspaceId }), !ws.plain {
                        NavigationLink(value: ChangesRoute(workspaceKey: ws.id, chatId: chat.worktree ? chat.chatId : nil)) { Label("변경 보기", systemImage: "plus.forwardslash.minus") }
                    }
                    if canStartGoal(chat) {
                        Button { goalText = GoalText(text: "") } label: { Label("목표 시작", systemImage: "target") }
                            .disabled(model.link != .online)
                    }
                    ModelMenu(chat: chat, askingBypass: $askingBypass)
                }
            }
            .sheet(item: $goalText) { GoalStartView(chatKey: key, text: $0.text) }
            .confirmationDialog("권한을 전체 허용할까요?", isPresented: $askingBypass, titleVisibility: .visible) {
                Button("전체 허용", role: .destructive) { model.setPermission("bypassPermissions", in: chat) }
            } message: { Text("이 채팅의 명령 실행과 파일 수정이 확인 없이 맥에서 진행됩니다.") }
            .onAppear { model.markRead(chat) }
            .onChange(of: chat.updatedAt) { model.markRead(chat) }
            .onChange(of: chat.busy) { model.markRead(chat) }
        } else if model.opening.contains(key) {
            Loading("맥에서 채팅을 여는 중")
        } else if let why = model.errors["chat.open"] {
            ContentUnavailableView("채팅을 열지 못했습니다", systemImage: "exclamationmark.triangle", description: Text(why))
        } else if model.workspaces.isEmpty {
            EmptyState(title: "열린 워크스페이스가 없습니다", icon: "folder", text: "맥의 가온에서 워크스페이스를 여세요.")
        } else {
            ContentUnavailableView("채팅이 닫혔습니다", systemImage: "bubble.left", description: Text("맥에서 닫았거나 더는 열려 있지 않습니다."))
        }
    }

    /// 원격 제어를 허용한 폰의 Claude 채팅. 일반 채팅과 이미 목표가 있는 채팅에는 없다.
    private func canStartGoal(_ chat: ChatState) -> Bool {
        let plain = model.workspaces.first { $0.connId == chat.connId && $0.workspaceId == chat.workspaceId }?.plain ?? false
        return model.controlAllowed && (chat.harness ?? "claude") == "claude" && !plain && (model.goals.of(chat)?.finished ?? true)
    }

    @ViewBuilder private func row(_ line: ChatLine, _ chat: ChatState) -> some View {
        switch line {
        case .item(let item): ItemView(item: item)
        case .tools(let calls): ToolRun(calls: calls, chat: chat)
        }
    }

    private func conversation(_ chat: ChatState) -> some View {
        let lines = chatLines(chat.items)
        let split = lazySplit(lines.count)
        return ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    if split > 0 {
                        LazyVStack(alignment: .leading, spacing: Space.l) { ForEach(lines[..<split]) { row($0, chat) } }.padding(.bottom, Space.l)
                    }
                    VStack(alignment: .leading, spacing: Space.l) {
                        ForEach(lines[split...]) { row($0, chat) }
                        ForEach(chat.pending) { p in
                            if let qs = p.questions {
                                QuestionCard(questions: qs) { answers in model.answer(p, allow: answers != nil, answers: answers, in: chat) }
                            } else {
                                PermissionCard(permission: p) { model.answer(p, allow: $0, in: chat) }
                            }
                        }
                        // 끊긴 채 누르면 답이 사라지므로 붙어 있을 때만 받는다.
                        .disabled(model.link != .online)
                        ForEach(model.outbox.list(chat)) { OutboxBubble(item: $0) }
                        if chat.busy && chat.pending.isEmpty && model.outbox.list(chat).isEmpty {
                            HStack(spacing: Space.m) { ProgressView().controlSize(.small); Text("응답 중").font(.footnote).foregroundStyle(.secondary) }
                                .accessibilityElement(children: .combine)
                        }
                    }
                    Color.clear.frame(height: Space.hair).id("end").background { ScrollTouchProbe(touch: touch) }
                }
                .padding(.horizontal, Space.xl)
                .padding(.vertical, Space.l)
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
                if chat.items.isEmpty && chat.pending.isEmpty && !chat.busy && model.outbox.list(chat).isEmpty {
                    ContentUnavailableView("새 채팅", systemImage: "bubble.left.and.text.bubble.right", description: Text("맥의 이 폴더에서 할 일을 적어 보내세요."))
                }
            }
            .overlay(alignment: .bottomTrailing) {
                if tail.showsJump {
                    Button {
                        tail.jump()
                        proxy.scrollTo("end", anchor: .bottom)
                    } label: {
                        Image(systemName: "arrow.down").font(.body.weight(.semibold)).iconTap()
                            .background(.regularMaterial, in: Circle())
                            .overlay { Circle().strokeBorder(Tone.line) }
                    }
                    .padding(Space.l)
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

private struct GoalText: Identifiable {
    let id = UUID()
    let text: String
}

/// 이 채팅의 모델과 권한 모드. 바꾸면 다음 말부터 쓴다.
private struct ModelMenu: View {
    let chat: ChatState
    @Binding var askingBypass: Bool
    @Environment(GaonModel.self) private var model

    var body: some View {
        let models = model.models(for: chat)
        let modes = model.controlAllowed ? model.permissionModes(for: chat) : []
        let bypass = chat.permissionMode == "bypassPermissions"
        if !models.isEmpty || !modes.isEmpty {
            let current = models.first { $0.id == chat.model }
            Menu {
                if !models.isEmpty {
                    Picker("모델", selection: Binding(get: { chat.model }, set: { model.configure(chat, model: $0, effort: chat.effort) })) {
                        Text("기본 모델").tag(String?.none)
                        ForEach(models) { Text($0.label).tag(Optional($0.id)) }
                    }
                }
                if !modes.isEmpty {
                    Picker("권한 모드", selection: Binding(get: { chat.permissionMode ?? "default" }, set: {
                        if $0 == "bypassPermissions" { askingBypass = true } else { model.setPermission($0, in: chat) }
                    })) {
                        ForEach(modes, id: \.self) { Text(permissionLabel($0)).tag($0) }
                    }
                    .pickerStyle(.menu)
                }
                if let current, !current.efforts.isEmpty {
                    Picker("추론 강도", selection: Binding(get: { chat.effort }, set: { model.configure(chat, model: current.id, effort: $0) })) {
                        Text("기본 강도").tag(String?.none)
                        ForEach(current.efforts, id: \.self) { Text($0).tag(Optional($0)) }
                    }
                    .pickerStyle(.menu)
                }
            } label: {
                Label(current?.label ?? "모델", systemImage: bypass ? "exclamationmark.shield.fill" : "slider.horizontal.3").labelStyle(.iconOnly)
                    .foregroundStyle(bypass ? Tone.danger : Tone.accent)
            }
            .disabled(model.link != .online)
            .accessibilityLabel("모델: \(current?.label ?? "기본값")\(bypass ? ", 권한 전체 허용" : "")")
        }
    }
}

private struct ItemView: View {
    let item: ChatItem

    var body: some View {
        switch item {
        case .user(_, let text, let images):
            UserBubble(text: text, images: images)
        case .assistant(_, let text):
            MarkdownView(text: text).equatable()
                .contextMenu { Button("답 전체 복사", systemImage: "doc.on.doc") { UIPasteboard.general.string = text } }
        case .tool:
            EmptyView() // 도구는 묶어서 ToolRun이 그린다.
        case .error(_, let message):
            Label(message, systemImage: "exclamationmark.triangle.fill").font(.footnote).foregroundStyle(Tone.danger)
        }
    }
}

private struct UserBubble: View {
    let text: String
    let images: Int

    var body: some View {
        VStack(alignment: .trailing, spacing: Space.xs) {
            if images > 0 { Label("사진 \(images)장", systemImage: "photo").font(.footnote).foregroundStyle(.secondary) }
            if !text.isEmpty { Text(text).textSelection(.enabled).accessibilityLabel("내 메시지: \(text)") }
        }
        .padding(.horizontal, Space.l)
        .padding(.vertical, Space.m)
        .background(Tone.card, in: RoundedRectangle(cornerRadius: Radius.l))
        .frame(maxWidth: .infinity, alignment: .trailing)
        .padding(.leading, Space.wide)
    }
}

/// 보냈지만 맥의 채팅에 아직 들어가지 않은 메시지. 들어가면 대화의 것으로 바뀐다.
private struct OutboxBubble: View {
    let item: OutboxItem

    var body: some View {
        VStack(alignment: .trailing, spacing: Space.xs) {
            UserBubble(text: item.message.text, images: item.message.images.count)
            switch item.status {
            case .sending: note("보내는 중")
            case .unconfirmed: note("맥에 들어갔는지 확인하는 중")
            case .failed(let why):
                VStack(alignment: .leading, spacing: Space.m) {
                    Label { Text("보내지 못했습니다. \(why)").font(.footnote) } icon: { Image(systemName: "exclamationmark.circle.fill").foregroundStyle(Tone.danger) }
                    OutboxActions(item: item)
                }
                .card(Tone.danger)
            }
        }
    }

    private func note(_ text: String) -> some View {
        HStack(spacing: Space.xs) { ProgressView().controlSize(.mini); Text(text).font(.caption).foregroundStyle(.secondary) }.accessibilityElement(children: .combine)
    }
}

struct PermissionCard: View {
    let permission: PendingPermission
    let answer: (Bool) -> Void
    @State private var answered: Bool?

    var body: some View {
        VStack(alignment: .leading, spacing: Space.m) {
            Label {
                Text("\(permission.server.map { "\($0) · " } ?? "")\(permission.tool) 실행 허용?")
            } icon: {
                Image(systemName: "hand.raised.fill").foregroundStyle(Tone.attention)
            }
                .font(Face.cardTitle)
            if let detail = permission.detail {
                ScrollView {
                    Text(verbatim: detail).font(Face.code).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading)
                }
                .boxHeight(Size.boxShort)
                .padding(Space.m)
                .background(.background, in: RoundedRectangle(cornerRadius: Radius.s))
            } else {
                Text("맥이 자세한 내용을 보내지 않았습니다. 맥에서 확인하세요.").font(.footnote).foregroundStyle(.secondary)
            }
            AdaptiveStack {
                Button("거부", role: .destructive) { answered = false; answer(false) }.buttonStyle(.bordered).tint(Tone.danger)
                Button("허용") { answered = true; answer(true) }.buttonStyle(.borderedProminent)
            }
        }
        .card(Tone.attention)
        .sensoryFeedback(trigger: answered) { _, now in now.map { $0 ? .success : .impact } }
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
        VStack(alignment: .leading, spacing: Space.l) {
            ForEach(Array(questions.enumerated()), id: \.offset) { i, q in
                VStack(alignment: .leading, spacing: Space.s) {
                    if let h = q.header { Text(h).font(.caption).foregroundStyle(.secondary) }
                    Text(q.question).font(Face.cardTitle)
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
                        .frame(minHeight: Size.tap)
                        .accessibilityElement(children: .combine)
                        .accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
                    }
                    TextField("직접 입력", text: Binding(get: { typed[i] ?? "" }, set: { typed[i] = $0 }))
                        .textFieldStyle(.roundedBorder)
                        .accessibilityLabel("\(q.question) 직접 입력")
                }
            }
            AdaptiveStack {
                Button("건너뛰기", role: .destructive) { done(nil) }.buttonStyle(.bordered).tint(Tone.danger)
                Button("답하기") {
                    var out: [String: String] = [:]
                    for (i, q) in questions.enumerated() { out[q.question] = answer(i) }
                    done(out)
                }
                .buttonStyle(.borderedProminent).disabled(!ready)
            }
        }
        .card(Tone.info)
        .sensoryFeedback(.selection, trigger: picked)
    }

    private func toggle(_ i: Int, _ label: String, multi: Bool) {
        var cur = picked[i] ?? []
        if let at = cur.firstIndex(of: label) { cur.remove(at: at) } else if multi { cur.append(label) } else { cur = [label] }
        picked[i] = cur
    }
}
