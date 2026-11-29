import Foundation
import Security

// ruri(MIT, justin06lee) ios/Ruri/Connection/Keychain.swift를 고쳐 씀: 서비스 이름을 바꾸고 Mac Catalyst 개발용 분기를 뺐다.

/// 맥이 발급한 기기 키. 이 기기에만 저장하고, 재부팅 후 한 번 잠금을 풀면 읽을 수 있다.
enum Keychain {
    private static let service = "pro.cntech.gaon.phone"

    private static func query(_ account: String) -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
    }

    static func save(_ secret: String, account: String) throws {
        delete(account: account)
        var item = query(account)
        item[kSecValueData as String] = Data(secret.utf8)
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        let status = SecItemAdd(item as CFDictionary, nil)
        guard status == errSecSuccess else {
            throw NSError(domain: NSOSStatusErrorDomain, code: Int(status))
        }
    }

    static func read(account: String) -> String? {
        var item = query(account)
        item[kSecReturnData as String] = true
        item[kSecMatchLimit as String] = kSecMatchLimitOne
        var found: CFTypeRef?
        guard SecItemCopyMatching(item as CFDictionary, &found) == errSecSuccess,
              let data = found as? Data
        else { return nil }
        return String(data: data, encoding: .utf8)
    }

    static func delete(account: String) {
        SecItemDelete(query(account) as CFDictionary)
    }
}
