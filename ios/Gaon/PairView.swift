import SwiftUI

/// 처음 실행했거나 연결을 끊은 뒤: 맥의 설정 → 폰에서 만든 링크를 붙여 넣는다.
struct PairView: View {
    @Environment(GaonModel.self) private var model
    @State private var text = ""
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 20) {
            Spacer()
            Text("가온").font(.largeTitle.bold())
            Text("맥에서 하던 채팅을 보고, 메시지를 보냅니다.").foregroundStyle(.secondary)
            VStack(alignment: .leading, spacing: 10) {
                Label("맥에서 가온 설정 → 폰을 엽니다", systemImage: "1.circle")
                Label("'링크 만들기'를 누르고 복사합니다", systemImage: "2.circle")
                Label("아래에 붙여 넣습니다 (같은 Wi-Fi 또는 Tailscale)", systemImage: "3.circle")
            }
            .font(.callout)
            TextField("gaon://pair?…", text: $text, axis: .vertical)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .lineLimit(1...4)
                .padding(12)
                .background(.quaternary, in: RoundedRectangle(cornerRadius: 10))
            if let error { Text(error).font(.footnote).foregroundStyle(.red) }
            Button {
                Task { await pair() }
            } label: {
                Group { if busy { ProgressView() } else { Text("연결") } }.frame(maxWidth: .infinity)
            }
            .buttonStyle(.borderedProminent)
            .controlSize(.large)
            .disabled(busy || text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            Spacer()
        }
        .padding(24)
    }

    private func pair() async {
        busy = true
        error = nil
        defer { busy = false }
        do { try await model.pair(with: text) } catch { self.error = error.localizedDescription }
    }
}
