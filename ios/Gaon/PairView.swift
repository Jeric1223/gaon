import SwiftUI

/// 처음 실행했거나 연결을 끊은 뒤: 맥의 설정 → 폰에 있는 QR을 찍거나 링크를 붙여 넣는다.
struct PairView: View {
    @State private var scanning = false
    @State private var pasting = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Space.xxl) {
                Image(systemName: "laptopcomputer.and.iphone")
                    .font(Face.hero).imageScale(.large)
                    .foregroundStyle(.tint)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: Space.m) {
                    Text("맥의 가온과 연결").font(.largeTitle.bold())
                    Text("맥에서 하던 채팅을 보고, 메시지를 보냅니다.").foregroundStyle(.secondary)
                }
                VStack(alignment: .leading, spacing: Space.l) {
                    Label("맥과 아이폰을 같은 Wi-Fi 또는 Tailscale에 둡니다", systemImage: "1.circle.fill")
                    Label("맥에서 가온 설정 → 폰 → 연결하기를 누릅니다", systemImage: "2.circle.fill")
                    Label("맥에 보이는 QR을 찍습니다", systemImage: "3.circle.fill")
                }
                .font(.callout)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(Space.xxl)
            .padding(.top, Space.wide)
        }
        .scrollBounceBehavior(.basedOnSize)
        .safeAreaInset(edge: .bottom) {
            VStack(spacing: Space.l) {
                Button { scanning = true } label: {
                    Label("QR 스캔", systemImage: "qrcode.viewfinder").frame(maxWidth: .infinity)
                }
                .buttonStyle(.borderedProminent)
                Button("링크 붙여넣기") { pasting = true }
            }
            .controlSize(.large)
            .padding(Space.xxl)
            .background(.background)
        }
        .fullScreenCover(isPresented: $scanning) { ScanView() }
        .sheet(isPresented: $pasting) { PasteLinkView() }
    }
}

/// 링크를 직접 붙여 넣어 연결한다. 카메라를 쓸 수 없을 때도 쓴다.
struct PasteLinkView: View {
    @Environment(GaonModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var text = ""
    @FocusState private var typing: Bool
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        NavigationStack {
            Form {
                // 큰 글자에서도 바로 보이게 맨 위에 둔다.
                if let error { Section { Text(error).foregroundStyle(Tone.danger) } }
                Section {
                    TextField("gaon://pair?…", text: $text, axis: .vertical)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .lineLimit(1...4)
                        .focused($typing)
                        .disabled(busy)
                    PasteButton(payloadType: String.self) { got in
                        Task { @MainActor in text = got.first ?? "" }
                    }
                    .disabled(busy)
                } footer: {
                    Text("맥의 가온 설정 → 폰에서 '링크 복사'를 누른 뒤 붙여 넣으세요.")
                }
            }
            .navigationTitle("링크 붙여넣기")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("취소") { dismiss() }.disabled(busy) }
                ToolbarItem(placement: .confirmationAction) {
                    if busy { ProgressView() } else {
                        Button("연결") { Task { await pair() } }
                            .disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    }
                }
            }
        }
        .interactiveDismissDisabled(busy)
    }

    /// 성공하면 앱이 홈으로 바뀌며 이 화면도 닫힌다.
    private func pair() async {
        typing = false // 결과를 키보드가 가리지 않게
        busy = true
        error = nil
        defer { busy = false }
        do {
            guard let link = PairLink(text) else { throw PairError.badLink }
            try await model.pair(with: link)
        } catch { self.error = error.localizedDescription }
    }
}
