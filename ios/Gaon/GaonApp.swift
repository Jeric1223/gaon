import SwiftUI

@main
struct GaonApp: App {
    @UIApplicationDelegateAdaptor(PushDelegate.self) private var pushDelegate
    @State private var model = GaonModel()
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            Group {
                // 시트로 띄우면 스캔 화면이 열려 있을 때 뜨지 않으므로 화면째 바꾼다.
                if let incoming = model.incoming { PairConfirmView(incoming: incoming).id(incoming.id) }
                else if model.isPaired { HomeView() }
                else { PairView() }
            }
            .onOpenURL { model.incoming = IncomingLink(url: $0) }
            .environment(model)
            .tint(Tone.accent)
            .onAppear {
                PushDelegate.onToken = { [model] in model.pushToken = $0 }
                model.connect()
            }
            // 백그라운드에서는 소켓을 닫고, 돌아오면 다시 붙어 스냅샷을 새로 받는다.
            .onChange(of: phase) { _, now in
                if now == .active { model.connect() } else if now == .background { model.disconnect() }
            }
        }
    }
}
