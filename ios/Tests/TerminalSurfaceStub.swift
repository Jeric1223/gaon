import SwiftUI

/// check.sh 전용. SwiftTerm을 받지 않고 나머지 코드를 타입체크하려고 TerminalSurface의 겉모양만 둔다. 앱에는 들어가지 않는다.
struct TerminalSurface: View {
    let controller: TerminalController
    let fontSize: CGFloat
    let palette: TerminalPalette
    var body: some View { EmptyView() }
}
