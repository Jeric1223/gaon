import SwiftUI

/// 맥이 알고 있는 Claude 요금제 사용량. 맥이 주지 않은 값은 보이지 않는다.
struct UsageView: View {
    @Environment(GaonModel.self) private var model

    var body: some View {
        NavigationStack {
            List {
                if let u = model.usage {
                    Section {
                        if let v = u.fiveHour { meter("5시간", v, u.resets?.fiveHour) }
                        if let v = u.weekly { meter("이번 주", v, u.resets?.weekly) }
                        if let s = u.scoped { meter("이번 주 · \(s.label)", s.percent, u.resets?.scoped) }
                    } header: { Text("Claude 요금제") } footer: {
                        if let at = model.usageAt { Text("\(at.formatted(date: .omitted, time: .shortened))에 받음 · 당겨서 새로고침") }
                    }
                }
            }
            .overlay {
                if model.usage == nil {
                    if model.usageAsked, model.link == .online { ProgressView("사용량을 묻는 중…") } else {
                        EmptyState(title: "사용량을 받지 못했습니다", icon: "gauge.with.dots.needle.0percent", text: "맥에서 워크스페이스가 열려 있고 Claude Code에 로그인돼 있어야 합니다. 당겨서 다시 물을 수 있습니다.")
                    }
                }
            }
            .navigationTitle("사용량")
            .refreshable { model.askUsage() }
            .onAppear { model.askUsage() }
            .onChange(of: model.workspaces.isEmpty) { if model.usage == nil { model.askUsage() } }
        }
    }

    private func meter(_ title: String, _ percent: Double, _ resets: Double?) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(title)
                Spacer()
                Text("\(Int(percent.rounded()))%").monospacedDigit().foregroundStyle(percent >= 90 ? .red : .secondary)
            }
            ProgressView(value: min(max(percent, 0), 100), total: 100).tint(percent >= 90 ? .red : percent >= 70 ? .orange : .accentColor)
            if let resets {
                Text("\(Date(timeIntervalSince1970: resets / 1000).formatted(.dateTime.month().day().hour().minute()))에 초기화").font(.caption).foregroundStyle(.secondary)
            }
        }
        .padding(.vertical, 4)
        .accessibilityElement(children: .combine)
    }
}
