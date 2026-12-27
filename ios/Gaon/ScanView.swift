@preconcurrency import AVFoundation
import SwiftUI
import UIKit

/// 맥에 보이는 연결 QR을 찍어 연결한다. 성공하면 앱이 홈으로 바뀌며 이 화면도 닫힌다.
struct ScanView: View {
    private enum Phase: Equatable { case asking, denied, noCamera, scanning, connecting, failed(String) }

    @Environment(GaonModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL
    @Environment(\.scenePhase) private var scene
    @State private var phase = Phase.asking
    @State private var pasting = false

    var body: some View {
        NavigationStack {
            content
                .navigationTitle("QR 스캔")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button("닫기") { dismiss() }.disabled(phase == .connecting)
                    }
                }
        }
        .task { await prepare() }
        // 설정 앱에서 카메라를 켜고 돌아온 경우.
        .onChange(of: scene) { _, now in
            if now == .active, phase == .denied { Task { await prepare() } }
        }
        .sheet(isPresented: $pasting) { PasteLinkView() }
    }

    @ViewBuilder private var content: some View {
        switch phase {
        case .asking:
            Loading("카메라를 준비하는 중")
        case .connecting:
            Loading("맥에 연결하는 중")
        case .denied:
            message("카메라가 꺼져 있습니다", "camera.fill", "QR을 찍으려면 설정에서 가온의 카메라를 켜세요. 링크를 붙여 넣어도 됩니다.") {
                Button("설정 열기") {
                    if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) }
                }
            }
        case .noCamera:
            message("카메라를 쓸 수 없습니다", "camera.fill", "맥에서 링크를 복사해 붙여 넣으세요.") { EmptyView() }
        case .failed(let why):
            message("연결하지 못했습니다", "exclamationmark.triangle", why) {
                Button("다시 스캔") { Task { await prepare() } }
            }
        case .scanning:
            ZStack(alignment: .bottom) {
                // 붙여넣기 시트 뒤에서는 찍지 않는다.
                QrCamera(running: !pasting, onCode: scanned, onUnavailable: { phase = .noCamera }).ignoresSafeArea()
                RoundedRectangle(cornerRadius: Radius.xl)
                    .strokeBorder(Tone.onCamera, lineWidth: Size.scanLine)
                    .frame(width: Size.scanFrame, height: Size.scanFrame)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .accessibilityHidden(true)
                VStack(spacing: Space.xl) {
                    Text("맥의 가온 설정 → 폰에 있는 QR을 비추세요").font(.callout).multilineTextAlignment(.center)
                    Button("링크 붙여넣기") { pasting = true }.buttonStyle(.bordered).tint(Tone.onCamera)
                }
                .foregroundStyle(Tone.onCamera)
                .padding(Space.xxl)
                .frame(maxWidth: .infinity)
                .background(Tone.cameraShade)
            }
        }
    }

    private func message(_ title: String, _ icon: String, _ text: String, @ViewBuilder action: () -> some View) -> some View {
        ContentUnavailableView {
            Label(title, systemImage: icon)
        } description: {
            Text(text)
        } actions: {
            action().buttonStyle(.borderedProminent)
            Button("링크 붙여넣기") { pasting = true }
        }
    }

    private func prepare() async {
        let allowed: Bool
        switch AVCaptureDevice.authorizationStatus(for: .video) {
        case .authorized: allowed = true
        case .notDetermined: allowed = await AVCaptureDevice.requestAccess(for: .video)
        default: allowed = false
        }
        phase = !allowed ? .denied : AVCaptureDevice.default(for: .video) == nil ? .noCamera : .scanning
    }

    private func scanned(_ text: String) {
        guard phase == .scanning, !pasting else { return }
        guard let link = PairLink(text) else {
            UINotificationFeedbackGenerator().notificationOccurred(.error)
            phase = .failed(PairError.badCode.localizedDescription)
            return
        }
        UINotificationFeedbackGenerator().notificationOccurred(.success)
        phase = .connecting
        Task {
            do { try await model.pair(with: link) } catch { phase = .failed(error.localizedDescription) }
        }
    }
}

/// QR만 읽는 뒷면 카메라.
private struct QrCamera: UIViewRepresentable {
    let running: Bool
    let onCode: (String) -> Void
    let onUnavailable: () -> Void

    func makeUIView(context: Context) -> CameraView {
        let view = CameraView()
        if !view.setUp() { Task { @MainActor in onUnavailable() } }
        return view
    }

    func updateUIView(_ view: CameraView, context: Context) {
        view.onCode = onCode
        view.run(running)
    }

    static func dismantleUIView(_ view: CameraView, coordinator: ()) { view.run(false) }

    final class CameraView: UIView, AVCaptureMetadataOutputObjectsDelegate {
        var onCode: ((String) -> Void)?
        private let session = AVCaptureSession()
        /// 카메라를 켜고 끄는 일은 오래 걸려 화면을 막으므로 따로 차례로 한다.
        private let queue = DispatchQueue(label: "gaon.scan")

        override class var layerClass: AnyClass { AVCaptureVideoPreviewLayer.self }

        func setUp() -> Bool {
            guard let device = AVCaptureDevice.default(for: .video),
                  let input = try? AVCaptureDeviceInput(device: device), session.canAddInput(input) else { return false }
            session.addInput(input)
            let output = AVCaptureMetadataOutput()
            guard session.canAddOutput(output) else { return false }
            session.addOutput(output)
            guard output.availableMetadataObjectTypes.contains(.qr) else { return false }
            output.setMetadataObjectsDelegate(self, queue: .main)
            output.metadataObjectTypes = [.qr]
            if let preview = layer as? AVCaptureVideoPreviewLayer {
                preview.session = session
                preview.videoGravity = .resizeAspectFill
            }
            return true
        }

        func run(_ on: Bool) {
            queue.async { [session] in
                if on, !session.isRunning { session.startRunning() } else if !on, session.isRunning { session.stopRunning() }
            }
        }

        nonisolated func metadataOutput(_ output: AVCaptureMetadataOutput, didOutput objects: [AVMetadataObject], from connection: AVCaptureConnection) {
            guard let text = objects.lazy.compactMap({ ($0 as? AVMetadataMachineReadableCodeObject)?.stringValue }).first else { return }
            // 위에서 메인 큐로 받기로 했다.
            MainActor.assumeIsolated { onCode?(text) }
        }
    }
}
