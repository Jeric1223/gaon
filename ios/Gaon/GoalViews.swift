import SwiftUI

/// 채팅 위의 목표 카드: 상태·목표·지금 하는 일, 펼치면 목표 전문과 진행 타임라인·지난 목표. 원격 제어를 허용한 폰은 할 일을 덧붙인다.
struct GoalBar: View {
    let goal: GoalState
    @Environment(GaonModel.self) private var model
    @State private var open = false
    @State private var stopping = false
    @State private var closed = false
    @State private var adding = false
    @State private var extra = ""

    var body: some View { if !(closed && goal.finished) { card } }

    private var card: some View {
        VStack(alignment: .leading, spacing: Space.m) {
            head
            if let now = goal.nowLine { Text(now).font(.footnote).lineLimit(2).frame(maxWidth: .infinity, alignment: .leading) }
            meta
            if goal.question != nil { GoalAnswer(goal: goal) }
            if adding, canAdd { addBox }
            if open { detail }
        }
        .padding(Space.l)
        .background(Tone.card, in: RoundedRectangle(cornerRadius: Radius.m))
        .overlay { RoundedRectangle(cornerRadius: Radius.m).strokeBorder(border, lineWidth: Space.hair) }
        .padding(.horizontal, Space.l)
        .padding(.vertical, Space.s)
        .sensoryFeedback(.impact, trigger: goal.goal.status)
        .confirmationDialog("목표를 중단할까요?", isPresented: $stopping, titleVisibility: .visible) {
            Button("중단", role: .destructive) { model.control(goal, "stop") }
        } message: {
            Text("지금 하던 응답도 멈추고, 다시 이어 갈 수 없습니다.")
        }
    }

    private var border: Color {
        switch goal.goal.status {
        case "running", "deciding": Tone.info
        case "waiting-user": Tone.attention
        default: Tone.line
        }
    }

    private func toggle() { withAnimation(.snappy) { open.toggle() } }

    private var head: some View {
        AdaptiveStack(spacing: Space.xs) {
            Button(action: toggle) {
                AdaptiveStack(spacing: Space.s) {
                    GoalBadge(goal: goal)
                    Text(goal.goal.text).font(Face.cardTitle).lineLimit(2).multilineTextAlignment(.leading)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(.rect)
            }
            .buttonStyle(.plain)
            HStack(spacing: 0) {
                if canAdd { action("할 일 추가", "plus") { adding.toggle() } }
                if goal.goal.status == "paused" { action("재개", "play.fill") { model.control(goal, "resume") } }
                else if !goal.finished { action("일시정지", "pause.fill") { model.control(goal, "pause") } }
                if goal.finished { Button { closed = true } label: { Image(systemName: "xmark").font(.footnote).iconTap() }.buttonStyle(.borderless).accessibilityLabel("목표 닫기") }
                else { action("중단", "stop.fill") { stopping = true } }
                Button(action: toggle) { Image(systemName: open ? "chevron.up" : "chevron.down").font(.footnote).iconTap() }
                    .buttonStyle(.borderless)
                    .accessibilityLabel(open ? "진행 상황 접기" : "진행 상황 보기")
            }
        }
    }

    private var canAdd: Bool { model.controlAllowed && !goal.finished }

    private var addBox: some View {
        let text = extra.trimmingCharacters(in: .whitespacesAndNewlines)
        return VStack(alignment: .leading, spacing: Space.m) {
            TextField("추가할 일", text: $extra, axis: .vertical).lineLimit(1...5).textFieldStyle(.roundedBorder)
                .accessibilityLabel("목표에 추가할 일")
            Button("추가") { model.addToGoal(goal, text); extra = ""; adding = false }
                .buttonStyle(.borderedProminent)
                .disabled(text.isEmpty || text.utf16.count > 2000 || model.link != .online)
        }
    }

    private var meta: some View {
        let added = goal.goal.added?.count ?? 0
        let start = goal.goal.status == "scheduled" ? goal.goal.startAt.map { Date(timeIntervalSince1970: $0 / 1000).formatted(date: .numeric, time: .shortened) + " 시작" } : nil
        return Text([goal.progress, added > 0 ? "추가 \(added)건" : nil, start].compactMap { $0 }.joined(separator: " · "))
            .font(.caption).foregroundStyle(.secondary).monospacedDigit()
    }

    private var detail: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Space.l) {
                section("목표") {
                    Text(goal.goal.text).textSelection(.enabled)
                    if let verify = goal.goal.verify { Text("완료 검사 \(verify)").font(Face.codeSmall).foregroundStyle(.secondary) }
                    ForEach(Array((goal.goal.added ?? []).enumerated()), id: \.offset) { _, a in Label(a, systemImage: "plus") }
                }
                section("진행 · 최근 것부터") {
                    if goal.timeline.isEmpty { Text("비서가 첫 판단을 내리면 여기에 쌓입니다").foregroundStyle(.secondary) }
                    ForEach(goal.timeline) { step($0) }
                }
                history
            }
            .font(.footnote)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .boxHeight(Size.boxTall)
    }

    private func section(_ title: String, @ViewBuilder _ content: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: Space.s) {
            Text(title).font(Face.badge).foregroundStyle(.secondary)
            content()
        }
    }

    private func step(_ s: GoalStep) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: Space.m) {
            Image(systemName: s.icon).foregroundStyle(s.failed ? Tone.danger : Tone.accent).frame(width: Size.icon)
            VStack(alignment: .leading, spacing: Space.xxs) {
                HStack(spacing: Space.s) {
                    Text(s.label).font(Face.badge)
                    if let at = s.at { Text(at, style: .time).font(.caption).foregroundStyle(.secondary) }
                }
                Text(s.note)
            }
        }
        .accessibilityElement(children: .combine)
    }

    private var history: some View {
        let past = goalHistory(model.goals, of: goal)
        return DisclosureGroup(past.summary) {
            VStack(alignment: .leading, spacing: Space.s) {
                ForEach(past.list.prefix(20)) { g in
                    AdaptiveStack(spacing: Space.s) {
                        GoalBadge(goal: g)
                        Text(g.goal.text).lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
                        Text(String(format: "$%.2f", g.goal.costUsd ?? 0)).foregroundStyle(.secondary).monospacedDigit()
                    }
                }
            }
            .padding(.top, Space.s)
        }
    }

    private func action(_ label: String, _ icon: String, _ run: @escaping () -> Void) -> some View {
        Button(action: run) { Image(systemName: icon).iconTap() }
            .buttonStyle(.borderless)
            .disabled(model.link != .online)
            .accessibilityLabel("목표 \(label)")
    }
}

struct GoalBadge: View {
    let goal: GoalState
    private var color: Color {
        switch goal.goal.status {
        case "waiting-user": Tone.attention
        case "failed", "stopped": Tone.danger
        case "done": Tone.ok
        case "paused", "scheduled": Tone.idle
        default: Tone.info
        }
    }
    var body: some View {
        Text(goal.statusText).font(Face.badge).foregroundStyle(color)
            .padding(.horizontal, Space.s).padding(.vertical, Space.xxs).background(Tone.fill(color), in: Capsule())
    }
}

/// 비서가 묻는 질문과 답 칸. 채팅과 피드가 같이 쓴다.
struct GoalAnswer: View {
    let goal: GoalState
    @Environment(GaonModel.self) private var model
    @State private var answer = ""
    @State private var replies = 0

    var body: some View {
        let text = answer.trimmingCharacters(in: .whitespacesAndNewlines)
        VStack(alignment: .leading, spacing: Space.m) {
            Label { Text(goal.question ?? "").font(Face.cardTitle) } icon: { Image(systemName: "questionmark.bubble.fill").foregroundStyle(Tone.attention) }
            TextField("답", text: $answer, axis: .vertical).lineLimit(1...5).textFieldStyle(.roundedBorder)
            Button("답하기") { model.reply(goal, text); answer = ""; replies += 1 }
                .buttonStyle(.borderedProminent)
                .disabled(text.isEmpty || model.link != .online)
        }
        .card(Tone.attention)
        .sensoryFeedback(.success, trigger: replies)
    }
}
