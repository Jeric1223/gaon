import SwiftUI

/// 채팅 한 개: 대화, 권한 요청 카드, 입력창. 맥에서 하던 대화가 그대로 실시간으로 보인다.
struct ChatView: View {
    let key: String
    @Environment(GaonModel.self) private var model
    @State private var draft = ""

    var body: some View {
        if let chat = model.chat(key) {
            VStack(spacing: 0) {
                ScrollViewReader { proxy in
                    ScrollView {
                        LazyVStack(alignment: .leading, spacing: 10) {
                            ForEach(chat.items) { ItemView(item: $0) }
                            ForEach(chat.pending) { p in
                                if let qs = p.questions {
                                    QuestionCard(questions: qs) { answers in
                                        model.answer(p, allow: answers != nil, answers: answers, in: chat)
                                    }
                                } else {
                                    PermissionCard(permission: p) { model.answer(p, allow: $0, in: chat) }
                                }
                            }
                            Color.clear.frame(height: 1).id("end")
                        }
                        .padding(.horizontal, 16)
                        .padding(.vertical, 12)
                    }
                    .onChange(of: chat.items.count) { proxy.scrollTo("end") }
                    .onChange(of: chat.items.last) { proxy.scrollTo("end") }
                    .onAppear { proxy.scrollTo("end") }
                }
                if let notice = model.notice {
                    Text(notice).font(.footnote).foregroundStyle(.red).padding(.horizontal, 16).padding(.top, 6)
                        .onTapGesture { model.notice = nil }
                }
                queueChips(chat)
                composer(chat)
            }
            .navigationTitle(chat.name)
            .onAppear { model.markRead(chat) }
            .onChange(of: chat.updatedAt) { model.markRead(chat) }
            .onChange(of: chat.busy) { model.markRead(chat) }
            .navigationBarTitleDisplayMode(.inline)
        } else {
            ContentUnavailableView("채팅이 닫혔습니다", systemImage: "bubble.left")
        }
    }

    /// 응답이 끝나면 차례로 보낼 말. 탭하면 뺀다.
    @ViewBuilder
    private func queueChips(_ chat: ChatState) -> some View {
        let items = model.queue.list(chat.id)
        if !items.isEmpty {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    ForEach(Array(items.enumerated()), id: \.offset) { i, text in
                        Button { model.dequeue(at: i, in: chat) } label: {
                            Label(text, systemImage: "xmark.circle.fill").labelStyle(.titleAndIcon).lineLimit(1).font(.footnote)
                        }
                        .buttonStyle(.bordered)
                        .accessibilityLabel("대기 중인 메시지 빼기: \(text)")
                    }
                }
                .padding(.horizontal, 12)
            }
        }
    }

    private func composer(_ chat: ChatState) -> some View {
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        return HStack(alignment: .bottom, spacing: 8) {
            TextField(chat.busy ? "응답 중 — 보내면 대기열에 쌓임" : "메시지", text: $draft, axis: .vertical)
                .lineLimit(1...5)
                .padding(10)
                .background(.quaternary, in: RoundedRectangle(cornerRadius: 18))
            if chat.busy && text.isEmpty {
                Button { model.interrupt(chat) } label: { Image(systemName: "stop.circle.fill").font(.system(size: 32)) }
                    .accessibilityLabel("중단")
            } else {
                Button {
                    guard !text.isEmpty else { return }
                    draft = ""
                    model.send(text, in: chat)
                } label: { Image(systemName: "arrow.up.circle.fill").font(.system(size: 32)) }
                    .disabled(text.isEmpty)
                    .accessibilityLabel(chat.busy ? "대기열에 추가" : "보내기")
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
    }
}

private struct ItemView: View {
    let item: ChatItem

    /// 굵게·기울임·코드·링크 같은 인라인 마크다운만 그린다. 제목·목록·코드 블록은 원문 그대로 보인다.
    static func markdown(_ text: String) -> AttributedString {
        (try? AttributedString(markdown: text, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(text)
    }

    var body: some View {
        switch item {
        case .user(_, let text):
            Text(text)
                .padding(10)
                .background(.quaternary, in: RoundedRectangle(cornerRadius: 14))
                .frame(maxWidth: .infinity, alignment: .trailing)
        case .assistant(_, let text):
            Text(Self.markdown(text)).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading)
        case .tool(_, _, let name, let status):
            Label(name.isEmpty ? "도구" : name, systemImage: status == "failed" ? "xmark.circle" : status == "completed" ? "checkmark.circle" : "gearshape")
                .font(.footnote)
                .foregroundStyle(status == "failed" ? .red : .secondary)
        case .error(_, let message):
            Text(message).font(.footnote).foregroundStyle(.red)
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
