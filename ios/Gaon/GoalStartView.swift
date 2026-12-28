import SwiftUI

/// 목표 시작: 맥의 /goal 상자와 같은 칸. 분업과 이슈 목표는 맥에서만 한다.
struct GoalStartView: View {
    let chatKey: String
    @Environment(GaonModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var draft: GoalDraft
    @State private var scheduled = false
    @State private var time = Date.now
    /// 답을 기다리는 다듬기 요청과 보낸 원문.
    @State private var asked: (id: String, before: String)?
    @State private var before: String?
    @State private var failed: String?

    init(chatKey: String, text: String) {
        self.chatKey = chatKey
        _draft = State(initialValue: GoalDraft(text: text))
    }

    var body: some View {
        let chat = model.chat(chatKey)
        NavigationStack {
            Form {
                Section {
                    TextField("할 일", text: $draft.text, axis: .vertical).lineLimit(3...8).accessibilityLabel("목표 내용")
                        .disabled(asked != nil)
                    if asked != nil {
                        HStack {
                            ProgressView()
                            Text("Sonnet이 다듬는 중…")
                            Spacer()
                            Button("멈추기") { asked = nil }.buttonStyle(.borderless)
                        }
                    } else {
                        Button { refine(chat) } label: { Label("AI로 다듬기", systemImage: "sparkles") }
                            .disabled(!canRefine(chat))
                        if let original = before {
                            Button("원문으로 되돌리기") { draft.text = original; before = nil }
                        }
                    }
                    if let failed { Label(failed, systemImage: "exclamationmark.circle").foregroundStyle(Tone.attention) }
                } header: { Text("목표") }
                Section {
                    TextField("예: bun test", text: $draft.verify)
                        .font(Face.code).textInputAutocapitalization(.never).autocorrectionDisabled()
                        .accessibilityLabel("완료 검사 명령")
                } header: { Text("완료 검사 명령") } footer: { Text("맥에서 실행해 통과해야 끝납니다. 비우면 비서가 판단합니다.") }
                Section {
                    Toggle("권한까지 비서에게 맡기기", isOn: $draft.auto)
                } footer: {
                    if draft.auto { Text("권한을 비서가 대신 승인합니다. 명령 실행·파일 수정이 확인 없이 진행됩니다.").foregroundStyle(Tone.danger) }
                    else { Text("질문은 비서가 답하고, 권한은 내가 승인합니다.") }
                }
                Section {
                    Stepper("지시 상한 \(draft.maxSteps)", value: $draft.maxSteps, in: 1...1000)
                    TextField("비용 상한($), 없으면 비움", text: $draft.maxUsd).keyboardType(.decimalPad)
                    Picker("비서 모델", selection: $draft.model) {
                        ForEach(["sonnet", "opus", "haiku"], id: \.self) { Text($0).tag($0) }
                    }
                }
                Section {
                    Toggle("시각을 정해 시작", isOn: $scheduled)
                    if scheduled {
                        DatePicker("시작 시각", selection: $time, displayedComponents: .hourAndMinute)
                        Toggle("매일 반복", isOn: $draft.daily)
                    }
                } footer: {
                    if scheduled { Text("맥의 가온이 켜져 있어야 시작합니다. 지난 시각이면 내일 시작합니다.") }
                }
                if let why = blocked(chat) { Section { Label(why, systemImage: "exclamationmark.circle").foregroundStyle(Tone.attention) } }
            }
            .onChange(of: model.refined) { _, answer in
                guard let sent = asked, let answer, answer.id == sent.id else { return }
                asked = nil
                guard let text = answer.text else { failed = answer.error ?? "다듬지 못했습니다"; return }
                before = sent.before
                draft.text = text
            }
            // 맥이 요청을 거절했다(예전 맥, 원격 제어 꺼짐).
            .onChange(of: model.errors["goal.refine"]) { _, why in
                guard let why, asked != nil else { return }
                asked = nil
                failed = why
            }
            .navigationTitle("목표 시작")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("취소") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(scheduled ? "예약" : "시작") {
                        guard let chat else { return }
                        var out = draft
                        out.startAt = scheduled ? time : nil
                        model.startGoal(out, in: chat)
                        dismiss()
                    }
                    .disabled(asked != nil || blocked(chat) != nil)
                }
            }
        }
    }

    private func canRefine(_ chat: ChatState?) -> Bool {
        chat != nil && model.link == .online && model.controlAllowed && !draft.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    private func refine(_ chat: ChatState?) {
        guard let chat else { return }
        let id = UUID().uuidString
        asked = (id, draft.text)
        failed = nil
        model.refineGoal(id: id, draft.text, in: chat)
    }

    private func blocked(_ chat: ChatState?) -> String? {
        guard let chat else { return "채팅이 닫혔습니다" }
        if model.link != .online { return "맥과 끊겼습니다" }
        if !model.controlAllowed { return "맥에서 원격 제어를 껐습니다" }
        if chat.busy { return "응답이 끝난 뒤 시작할 수 있습니다" }
        return draft.problem
    }
}
