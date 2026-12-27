import SwiftUI

/// 채팅 위의 목표 띠: 상태와 진행, 일시정지·재개·중단. 펼치면 비서의 판단 일지.
struct GoalBar: View {
    let goal: GoalState
    @Environment(GaonModel.self) private var model
    @State private var open = false
    @State private var stopping = false
    @State private var closed = false

    var body: some View { if !(closed && goal.finished) { bar } }

    private var bar: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 4) {
                Button { withAnimation(.snappy) { open.toggle() } } label: {
                    VStack(alignment: .leading, spacing: 2) {
                        HStack(spacing: 6) {
                            GoalBadge(goal: goal)
                            Text(goal.progress).font(.caption).foregroundStyle(.secondary).monospacedDigit().lineLimit(1)
                        }
                        Text(goal.goal.text).font(.footnote).lineLimit(open ? 8 : 1).multilineTextAlignment(.leading)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .contentShape(.rect)
                }
                .buttonStyle(.plain)
                .accessibilityHint(open ? "접기" : "목표의 판단 일지 보기")
                if goal.goal.status == "paused" { action("재개", "play.fill") { model.control(goal, "resume") } }
                else if !goal.finished { action("일시정지", "pause.fill") { model.control(goal, "pause") } }
                if goal.finished { Button { closed = true } label: { Image(systemName: "xmark").font(.footnote).frame(width: 44, height: 44).contentShape(.rect) }.buttonStyle(.borderless).accessibilityLabel("목표 닫기") }
                else { action("중단", "stop.fill") { stopping = true } }
            }
            if let r = goal.goal.pauseReason, ["paused", "failed"].contains(goal.goal.status) { Text(r).font(.caption).foregroundStyle(.secondary) }
            if goal.question != nil { GoalAnswer(goal: goal) }
            if open {
                let log = goal.goal.log ?? []
                ScrollView {
                    VStack(alignment: .leading, spacing: 6) {
                        if log.isEmpty { Text("아직 판단 기록이 없습니다") }
                        ForEach(Array(log.enumerated()), id: \.offset) { _, l in Text("\(l.step) · \(l.action) — \(l.note)").frame(maxWidth: .infinity, alignment: .leading) }
                    }
                    .font(.caption)
                    .foregroundStyle(.secondary)
                }
                .frame(maxHeight: 180)
                .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 8)
        .background(.bar)
        .overlay(alignment: .bottom) { Divider() }
        .confirmationDialog("목표를 중단할까요?", isPresented: $stopping, titleVisibility: .visible) {
            Button("중단", role: .destructive) { model.control(goal, "stop") }
        } message: {
            Text("지금 하던 응답도 멈추고, 다시 이어 갈 수 없습니다.")
        }
    }

    private func action(_ label: String, _ icon: String, _ run: @escaping () -> Void) -> some View {
        Button(action: run) { Image(systemName: icon).frame(width: 44, height: 44).contentShape(.rect) }
            .buttonStyle(.borderless)
            .disabled(model.link != .online)
            .accessibilityLabel("목표 \(label)")
    }
}

struct GoalBadge: View {
    let goal: GoalState
    private var color: Color {
        switch goal.goal.status {
        case "waiting-user": .orange
        case "failed", "stopped": .red
        case "done": .green
        case "paused", "scheduled": .gray
        default: .blue
        }
    }
    var body: some View {
        Text(goal.statusText).font(.caption.weight(.semibold)).foregroundStyle(color)
            .padding(.horizontal, 7).padding(.vertical, 2).background(color.opacity(0.14), in: Capsule())
    }
}

/// 비서가 묻는 질문과 답 칸. 채팅과 피드가 같이 쓴다.
struct GoalAnswer: View {
    let goal: GoalState
    @Environment(GaonModel.self) private var model
    @State private var answer = ""

    var body: some View {
        let text = answer.trimmingCharacters(in: .whitespacesAndNewlines)
        VStack(alignment: .leading, spacing: 10) {
            Label { Text(goal.question ?? "").font(.subheadline.weight(.medium)) } icon: { Image(systemName: "questionmark.bubble.fill").foregroundStyle(.orange) }
            TextField("답", text: $answer, axis: .vertical).lineLimit(1...5).textFieldStyle(.roundedBorder)
            Button("답하기") { model.reply(goal, text); answer = "" }
                .buttonStyle(.borderedProminent)
                .disabled(text.isEmpty || model.link != .online)
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(.orange.opacity(0.12), in: RoundedRectangle(cornerRadius: 12))
    }
}
