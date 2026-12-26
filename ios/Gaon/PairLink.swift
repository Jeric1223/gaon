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
        // 이 값으로 접속 주소를 만든다. 경로나 다른 서버를 끼워 넣을 수 없게 주소에 쓰는 글자만 받는다.
        guard !hosts.isEmpty, hosts.allSatisfy({ $0.range(of: "^[A-Za-z0-9.:-]+$", options: .regularExpression) != nil }) else { return nil }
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
    case badCode
    case rejected
    case unreachable

    var errorDescription: String? {
        switch self {
        case .badLink: "가온 연결 링크가 아닙니다. 맥의 가온 설정 → 폰에서 복사한 링크를 붙여 넣으세요"
        case .badCode: "가온 연결 QR이 아닙니다. 맥의 가온 설정 → 폰에 있는 QR을 찍어 주세요"
        case .rejected: "QR이 만료됐거나 이미 쓴 것입니다. 맥에서 새로 만들어 주세요"
        case .unreachable: "맥에 닿지 않습니다. 맥에서 가온이 켜져 있는지, 같은 Wi-Fi 또는 Tailscale인지, 아이폰 설정에서 가온의 로컬 네트워크가 켜져 있는지 확인하세요"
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

/// 앱을 연 gaon:// 주소. 읽지 못했으면 link가 nil이다(화면이 이유를 보인다).
struct IncomingLink: Identifiable, Equatable {
    let id = UUID()
    let link: PairLink?

    init(url: URL) { link = PairLink(url.absoluteString) }
}
