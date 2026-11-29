import SwiftUI

@main
struct GaonApp: App {
    @UIApplicationDelegateAdaptor(PushDelegate.self) private var pushDelegate
    @State private var model = GaonModel()
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            Group {
                if model.isPaired { HomeView() } else { PairView() }
            }
            .environment(model)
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
