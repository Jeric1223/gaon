import Foundation

/// 맥이 만든 `gaon://pair?host=a,b&port=7778&ticket=T` 링크.
struct PairLink: Equatable {
    let hosts: [String]
    let port: Int
    let ticket: String

    init?(_ text: String) {
        guard let c = URLComponents(string: text.trimmingCharacters(in: .whitespacesAndNewlines)),
              c.scheme == "gaon", c.host == "pair" else { return nil }
        func value(_ name: String) -> String? { c.queryItems?.first { $0.name == name }?.value }
        guard let hostList = value("host"), let portText = value("port"), let port = Int(portText), (1...65535).contains(port),
              let ticket = value("ticket"), !ticket.isEmpty else { return nil }
        let hosts = hostList.split(separator: ",").map(String.init).filter { !$0.isEmpty }
        guard !hosts.isEmpty else { return nil }
        self.hosts = hosts
        self.port = port
        self.ticket = ticket
    }
}

/// 맥에 저장한 접속 정보(키는 Keychain, 주소는 UserDefaults).
struct Pairing: Codable, Equatable {
    var hosts: [String]
    var port: Int
}

enum PairError: LocalizedError {
    case badLink
    case rejected
    case unreachable

    var errorDescription: String? {
        switch self {
        case .badLink: "연결 링크 형식이 아닙니다"
        case .rejected: "링크가 만료됐거나 이미 썼습니다. 맥에서 새 링크를 만드세요"
        case .unreachable: "맥에 닿지 않습니다. 같은 Wi-Fi 또는 Tailscale인지 확인하세요"
        }
    }
}

enum PairClient {
    /// 링크의 주소를 차례로 시도해 티켓을 기기 키로 바꾼다. 응답한 첫 주소를 쓴다.
    static func redeem(_ link: PairLink, deviceName: String) async throws -> (key: String, host: String) {
        for host in link.hosts {
            guard let url = URL(string: "http://\(host.contains(":") ? "[\(host)]" : host):\(link.port)/pair") else { continue }
            var req = URLRequest(url: url, timeoutInterval: 4)
            req.httpMethod = "POST"
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = try JSONSerialization.data(withJSONObject: ["ticket": link.ticket, "name": deviceName])
            guard let (data, resp) = try? await URLSession.shared.data(for: req), let http = resp as? HTTPURLResponse else { continue }
            if http.statusCode == 200, let key = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["key"] as? String {
                return (key, host)
            }
            if http.statusCode == 401 { throw PairError.rejected }
        }
        throw PairError.unreachable
    }
}
