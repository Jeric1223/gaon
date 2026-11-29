import UIKit
import UserNotifications

/// 알림 권한을 묻고 APNs 기기 토큰을 받아 GaonModel에 넘긴다.
/// 푸시는 맥에 APNs 키(GAON_APNS_*)가 있고 앱이 Push Notifications 권한(aps-environment)으로 서명돼야 온다.
final class PushDelegate: NSObject, UIApplicationDelegate {
    /// GaonApp이 만든 모델을 받아 둔다(앱 델리게이트가 SwiftUI 상태보다 먼저 만들어지므로 나중에 채운다).
    nonisolated(unsafe) static var onToken: (@MainActor (String) -> Void)?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) { granted, _ in
            guard granted else { return }
            DispatchQueue.main.async { application.registerForRemoteNotifications() }
        }
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        let hex = deviceToken.map { String(format: "%02x", $0) }.joined()
        Task { @MainActor in Self.onToken?(hex) }
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        // 시뮬레이터이거나 서명에 푸시 권한이 없으면 실패한다. 앱 동작에는 영향이 없다.
    }
}
