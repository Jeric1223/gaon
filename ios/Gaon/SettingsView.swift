import SwiftUI

/// 연결된 맥의 상태와 연결 바꾸기·끊기.
struct SettingsView: View {
    @Environment(GaonModel.self) private var model
    @State private var confirmUnpair = false
    @State private var scanning = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    LabeledContent("상태") {
                        HStack(spacing: Space.m) {
                            LinkDot(link: model.link).accessibilityHidden(true)
                            Text(model.revoked ? "맥에서 해제함" : model.link == .online ? "연결됨" : model.link == .connecting ? "연결 중" : model.unreachable ? "맥에 닿지 않음" : "끊김")
                        }
                    }
                    if let pairing = model.pairing {
                        LabeledContent("주소") {
                            VStack(alignment: .trailing) {
                                ForEach(pairing.hosts, id: \.self) { Text(verbatim: "\($0):\(pairing.port)").font(Face.code) }
                            }
                        }
                    }
                    LabeledContent("터미널", value: model.terminalAllowed ? "허용됨" : "허용 안 됨")
                    LabeledContent("변경 보기", value: model.changesAllowed ? "허용됨" : "허용 안 됨")
                    LabeledContent("원격 제어", value: model.controlAllowed ? "허용됨" : "허용 안 됨")
                } header: { Text("연결된 맥") } footer: {
                    Text("터미널은 맥의 가온 설정 → 폰에서 '터미널 허용'을 켜고 만든 QR로 연결했을 때만 쓸 수 있습니다. 변경 보기와 원격 제어(권한 모드, 목표 시작)는 같은 화면의 연결된 폰 목록에서 켭니다.")
                }
                Section {
                    Button("다른 QR로 연결") { scanning = true }
                    Button("연결 끊기", role: .destructive) { confirmUnpair = true }
                }
                Section { LabeledContent("버전", value: Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "") }
            }
            .statusBanner()
            .navigationTitle("설정")
            .confirmationDialog("이 맥과의 연결을 끊을까요?", isPresented: $confirmUnpair, titleVisibility: .visible) {
                Button("연결 끊기", role: .destructive) { model.unpair() }
            } message: { Text("다시 쓰려면 맥에서 QR을 새로 만들어 찍어야 합니다.\(model.outbox.items.isEmpty ? "" : " 보내지 못한 메시지 \(model.outbox.items.count)개도 지워집니다.")") }
            .fullScreenCover(isPresented: $scanning) { ScanView() }
            // 이미 연결된 채로 새 맥에 붙으면 화면이 바뀌지 않으므로 직접 닫는다.
            .onChange(of: model.pairCount) { scanning = false }
        }
    }
}
