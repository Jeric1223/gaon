import SwiftUI

/// 새 채팅: 워크스페이스, 에이전트, 모델을 고른다.
struct NewChatView: View {
    /// 처음에 골라 둘 워크스페이스.
    let workspaceKey: String?
    /// 연 채팅의 키.
    let opened: (String) -> Void
    @Environment(GaonModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var type
    @State private var place: String?
    @State private var agent = "claude"
    @State private var modelId: String?
    @State private var effort: String?

    var body: some View {
        let ws = model.workspaceState(place ?? workspaceKey ?? "") ?? model.workspaces.first
        let agents = ws.map { agentChoices(model.agents[$0.connId] ?? [], plain: $0.plain) } ?? []
        let chosen = agents.first { $0.id == agent } ?? agents.first
        let picked = chosen?.models.first { $0.id == modelId }
        NavigationStack {
            Form {
                if model.link != .online { Section { Label("맥과 끊겼습니다. 다시 붙으면 열 수 있습니다.", systemImage: "wifi.slash").foregroundStyle(Tone.attention) } }
                Section {
                    Picker("워크스페이스", selection: Binding(get: { ws?.id }, set: { place = $0 })) {
                        ForEach(model.workspaces) { Text($0.plain ? "일반 채팅" : $0.name).tag(Optional($0.id)) }
                    }
                }
                Section {
                    ForEach(agents) { a in
                        Button { agent = a.id; modelId = nil; effort = nil } label: {
                            HStack {
                                Text(a.label).foregroundStyle(a.installed ? .primary : .secondary)
                                Spacer()
                                if !a.installed { Text("맥에 설치되지 않음").font(.footnote).foregroundStyle(.secondary) }
                                else if a.id == chosen?.id { Image(systemName: "checkmark").foregroundStyle(.tint) }
                            }
                            .contentShape(.rect)
                        }
                        .buttonStyle(.plain)
                        .disabled(!a.installed)
                        .accessibilityAddTraits(a.id == chosen?.id ? .isSelected : [])
                    }
                } header: { Text("에이전트") }
                Section {
                    if let models = chosen?.models, !models.isEmpty {
                        Picker("모델", selection: Binding(get: { picked?.id }, set: { modelId = $0; effort = nil })) {
                            Text("기본값").tag(String?.none)
                            ForEach(models) { Text($0.label).tag(Optional($0.id)) }
                        }
                        if let picked, !picked.efforts.isEmpty {
                            Picker("추론 강도", selection: $effort) {
                                Text("기본값").tag(String?.none)
                                ForEach(picked.efforts, id: \.self) { Text($0).tag(Optional($0)) }
                            }
                        }
                    } else {
                        LabeledContent("모델", value: "기본값")
                    }
                } footer: {
                    if chosen?.models.isEmpty != false { Text("이 에이전트의 모델 목록은 채팅을 한 번 연 뒤에 보입니다. 연 뒤에도 바꿀 수 있습니다.") }
                }
            }
            .navigationTitle("새 채팅")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("취소") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("열기") {
                        guard let ws, let chosen else { return }
                        let key = model.openChat(in: ws, agent: chosen.id, settings: chatSettings(model: picked?.id, effort: effort, in: chosen.models))
                        dismiss()
                        opened(key)
                    }
                    .disabled(ws == nil || chosen?.installed != true || model.link != .online)
                }
            }
        }
        .presentationDetents(type.isAccessibilitySize ? [.large] : [.medium, .large])
    }
}
