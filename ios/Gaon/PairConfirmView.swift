import SwiftUI

/// 기본 카메라나 다른 앱이 gaon:// 주소로 가온을 열었을 때. 어느 맥인지 보여 주고, 누른 뒤에만 연결한다.
struct PairConfirmView: View {
    let incoming: IncomingLink
    @Environment(GaonModel.self) private var model
    @State private var busy = false
    @State private var error: String?
    @State private var fails = 0
    /// 만료됐거나 쓴 QR은 다시 시도해도 되지 않는다.
    @State private var spent = false

    var body: some View {
        VStack(spacing: Space.xxl) {
            ScrollView {
                VStack(spacing: Space.xl) {
                    Image(systemName: failure == nil ? "laptopcomputer" : "exclamationmark.triangle")
                        .font(Face.hero).imageScale(.large)
                        .foregroundStyle(failure == nil ? AnyShapeStyle(.tint) : AnyShapeStyle(Tone.attention))
                        .accessibilityHidden(true)
                    Text(failure == nil ? "이 맥과 연결할까요?" : "연결하지 못했습니다").font(.title.bold())
                    if let failure {
                        Text(failure).foregroundStyle(.secondary)
                    } else {
                        Text(model.isPaired ? "지금 연결된 맥 대신 이 맥에 연결합니다. 내 맥에 보이는 QR을 직접 찍었을 때만 연결하세요." : "내 맥에 보이는 QR을 직접 찍었을 때만 연결하세요.")
                            .foregroundStyle(.secondary)
                    }
                    if let link = incoming.link {
                        VStack(alignment: .leading, spacing: Space.s) {
                            Text("맥 주소").font(.footnote).foregroundStyle(.secondary)
                            ForEach(link.hosts, id: \.self) { Text(verbatim: "\($0):\(link.port)").font(Face.address) }
                        }
                        // 큰 글자에서 주소가 두 줄이 돼도 왼쪽에 맞춘다.
                        .multilineTextAlignment(.leading)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(Space.xl)
                        .background(Tone.faint, in: RoundedRectangle(cornerRadius: Radius.m))
                        .accessibilityElement(children: .combine)
                    }
                }
                .multilineTextAlignment(.center)
                .padding(.top, Space.wide)
            }
            .scrollBounceBehavior(.basedOnSize)
            VStack(spacing: Space.l) {
                if let link = incoming.link, !spent {
                    Button { Task { await pair(link) } } label: {
                        Group { if busy { ProgressView() } else { Text(error == nil ? "연결" : "다시 시도") } }.frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.borderedProminent)
                }
                Button(failure == nil ? "취소" : "닫기") { model.incoming = nil }
            }
            .controlSize(.large)
            .disabled(busy)
        }
        .padding(Space.xxl)
        .sensoryFeedback(.error, trigger: fails)
        .onChange(of: failure, initial: true) { if failure != nil { fails += 1 } }
    }

    private var failure: String? { incoming.link == nil ? PairError.badCode.errorDescription : error }

    private func pair(_ link: PairLink) async {
        busy = true
        error = nil
        defer { busy = false }
        do {
            try await model.pair(with: link)
            // 연결하는 동안 다른 주소로 또 열렸으면 그 확인 화면은 남긴다.
            if model.incoming?.id == incoming.id { model.incoming = nil }
        } catch {
            if case PairError.rejected = error { spent = true }
            self.error = error.localizedDescription
        }
    }
}
