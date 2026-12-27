// swift-tools-version:6.0
// SwiftTerm 1.99.6(2ac12e98beadedc67cd56e622285a38f369075b8)에서 iOS 앱이 쓰는 소스만 그대로 옮긴 것이다. 소스는 고치지 않는다.
// 원본의 빌드 플러그인은 xcodebuild에서 사람이 신뢰해 줘야 돌아 빌드가 막힌다. 그것이 만들던 두 파일을 Generated/에 넣고 플러그인을 뺐다.
import PackageDescription

let package = Package(
    name: "SwiftTerm",
    platforms: [.iOS(.v14)],
    products: [.library(name: "SwiftTerm", targets: ["SwiftTerm"])],
    targets: [.target(name: "SwiftTerm")],
    swiftLanguageModes: [.v6]
)
