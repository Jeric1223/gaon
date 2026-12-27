import SwiftUI

struct TerminalRoute: Hashable { let workspaceKey: String }

/// 터미널 화면(SwiftTerm)과 앱 상태를 잇는다. 화면 쪽 동작은 TerminalSurface가 채운다.
@MainActor @Observable
final class TerminalController {
    /// Ctrl을 눌러 두었다. 다음 한 글자에 먹고 풀린다.
    var control = false
    /// 누른 주소. 확인을 받고 연다.
    var link: URL?
    private(set) var state = TerminalLink()
    /// 셸의 출력을 한 번이라도 받았다.
    private(set) var started = false

    @ObservationIgnored private var last: String?
    @ObservationIgnored var feed: ((_ text: String, _ replay: Bool) -> Void)?
    @ObservationIgnored var press: ((TerminalKey) -> Void)?
    @ObservationIgnored var setControl: ((Bool) -> Void)?
    @ObservationIgnored var focus: (() -> Void)?
    @ObservationIgnored var act: ((TerminalLink.Action) -> Void)?
    @ObservationIgnored var output: ((String) -> Void)?

    func sized(_ cols: Int, _ rows: Int) { state.sized(cols: cols, rows: rows).map { act?($0) } }
    /// 다른 맥 창에 붙으면 셸도 새것이라 옛 화면을 지우고 연다.
    func connected(_ conn: String?) {
        if let conn {
            if let last, last != conn, !state.exited { started = false; feed?("", true) }
            last = conn
        }
        state.connected(conn).map { act?($0) }
    }
    func input(_ data: String) { if !state.exited { output?(data) } }
    func received(_ text: String, replay: Bool) {
        started = true
        feed?(text, replay)
    }
    func exited() { state.exit(); started = true }

    func restart() {
        started = false
        feed?("", true)
        state.restart().map { act?($0) }
        focus?()
    }

    func toggleControl() {
        control.toggle()
        setControl?(control)
    }
}

/// 맥의 워크스페이스 폴더에서 도는 셸. 화면을 떠나도 셸은 맥에 남고, 다시 열면 지난 출력을 이어 보인다.
struct TerminalView: View {
    let workspaceKey: String
    @Environment(GaonModel.self) private var model
    @Environment(\.colorScheme) private var scheme
    @Environment(\.openURL) private var openURL
    @Environment(\.dismiss) private var dismiss
    @AppStorage("gaon.terminal.font") private var fontSize = 12.0
    @State private var controller = TerminalController()
    @State private var closing = false

    var body: some View {
        if let ws = model.workspaceState(workspaceKey), model.terminalAllowed {
            let conn = model.link == .online ? ws.connId : nil
            let palette = scheme == .dark ? TerminalPalette.dark : .light
            TerminalSurface(controller: controller, fontSize: fontSize, palette: palette)
                .padding(.horizontal, Space.xs)
                .background(Color(hex: palette.background))
                .overlay {
                    if let why = model.errors["term.open"] {
                        Failed(title: "셸을 열지 못했습니다", reason: why) { controller.restart() }.background(.background)
                    } else if !controller.started, model.link == .online {
                        Loading("맥에서 셸을 여는 중")
                    }
                }
                .statusBanner()
                .safeAreaInset(edge: .bottom, spacing: 0) {
                    VStack(spacing: 0) {
                        if controller.state.exited { ended }
                        TerminalKeys(controller: controller)
                    }
                }
                .navigationTitle(ws.name)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar(.hidden, for: .tabBar) // 한 줄이라도 더 보이게 한다.
                .toolbar {
                    ToolbarItem(placement: .topBarTrailing) {
                        Menu("터미널 메뉴", systemImage: "ellipsis.circle") {
                            ControlGroup {
                                Button("글자 작게", systemImage: "textformat.size.smaller") { fontSize = max(8, fontSize - 1) }.disabled(fontSize <= 8)
                                Button("글자 크게", systemImage: "textformat.size.larger") { fontSize = min(24, fontSize + 1) }.disabled(fontSize >= 24)
                            }
                            Button("셸 끝내기", systemImage: "xmark.circle", role: .destructive) { closing = true }
                        }
                    }
                }
                // 큰 글자에서도 물음과 취소가 다 보이게 가운데 창으로 묻는다.
                .alert("맥에서 도는 이 셸을 끝낼까요?", isPresented: $closing) {
                    Button("셸 끝내기", role: .destructive) {
                        model.closeTerminal(in: ws)
                        dismiss()
                    }
                    Button("취소", role: .cancel) {}
                } message: { Text("셸에서 돌던 명령도 함께 끝납니다. 그냥 뒤로 가면 셸은 그대로 남습니다.") }
                .alert("이 주소를 열까요?", isPresented: Binding(get: { controller.link != nil }, set: { if !$0 { controller.link = nil } }), presenting: controller.link) { url in
                    Button("열기") { openURL(url) }
                    Button("취소", role: .cancel) {}
                } message: { Text($0.absoluteString) }
                .onAppear {
                    model.showTerminal(in: ws, controller)
                    controller.connected(conn)
                    controller.focus?()
                }
                .onDisappear {
                    controller.connected(nil)
                    model.hideTerminal(in: ws, controller)
                }
                .onChange(of: conn) { controller.connected(conn) }
        } else if model.terminalAllowed {
            EmptyState(title: "워크스페이스가 닫혔습니다", icon: "folder", text: "맥의 가온에서 이 워크스페이스를 다시 열면 이어서 쓸 수 있습니다.")
        } else {
            ContentUnavailableView("터미널을 쓸 수 없습니다", systemImage: "terminal",
                                   description: Text("맥의 가온 설정 → 폰에서 \"터미널 허용\"을 켜고 QR을 새로 만들어 다시 연결하세요."))
        }
    }

    private var ended: some View {
        AdaptiveStack {
            Text("셸이 끝났습니다").font(.subheadline).frame(maxWidth: .infinity, alignment: .leading)
            Button("다시 열기") { controller.restart() }.buttonStyle(.borderedProminent).controlSize(.small)
        }
        .padding(.horizontal, Space.l).padding(.vertical, Space.m)
        .background(.bar)
    }
}

/// 폰 키보드에 없는 키 줄. 방향키는 누르고 있으면 되풀이한다.
private struct TerminalKeys: View {
    @Bindable var controller: TerminalController

    private struct Key: Identifiable {
        let label: String
        var icon: String?
        let key: TerminalKey
        var name: String?
        var id: TerminalKey { key }
    }

    private static let before = [Key(label: "esc", key: .escape, name: "Escape"), Key(label: "tab", key: .tab, name: "Tab")]
    private static let arrows = [
        Key(label: "왼쪽", icon: "arrow.left", key: .left), Key(label: "아래", icon: "arrow.down", key: .down),
        Key(label: "위", icon: "arrow.up", key: .up), Key(label: "오른쪽", icon: "arrow.right", key: .right),
    ]
    private static let after = [
        Key(label: "^C", key: .interrupt, name: "Control C, 멈추기"), Key(label: "/", key: .text("/"), name: "빗금"), Key(label: "|", key: .text("|"), name: "파이프"),
        Key(label: "~", key: .text("~"), name: "물결"), Key(label: "-", key: .text("-"), name: "빼기"), Key(label: "붙여넣기", icon: "doc.on.clipboard", key: .paste),
    ]

    var body: some View {
        HStack(spacing: 0) {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: Space.s) {
                    ForEach(Self.before) { button($0) }
                    Button { controller.toggleControl() } label: { cap("ctrl", nil, on: controller.control) }
                        .accessibilityLabel("Control")
                        .accessibilityValue(controller.control ? "켜짐, 다음 글자에 적용" : "꺼짐")
                    ForEach(Self.arrows) { button($0).buttonRepeatBehavior(.enabled) }
                    ForEach(Self.after) { button($0) }
                }
                .padding(.horizontal, Space.m)
            }
            Button { controller.press?(.hideKeyboard) } label: { cap("키보드", "keyboard", on: false) }
                .accessibilityLabel("키보드 보이기 또는 숨기기")
                .padding(.horizontal, Space.m)
        }
        .buttonStyle(.plain)
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge) // 키 줄이 화면을 다 차지하지 않게
        .padding(.vertical, Space.s)
        .background(.bar)
        .sensoryFeedback(.selection, trigger: controller.control)
    }

    private func button(_ k: Key) -> some View {
        Button { controller.press?(k.key) } label: { cap(k.label, k.icon, on: false) }.accessibilityLabel(k.name ?? k.label)
    }

    private func cap(_ label: String, _ icon: String?, on: Bool) -> some View {
        Group {
            if let icon { Image(systemName: icon) } else { Text(label) }
        }
        .font(Face.address)
        .frame(minWidth: Size.tap, minHeight: Size.tap)
        .padding(.horizontal, Space.xxs)
        .foregroundStyle(on ? AnyShapeStyle(Tone.onAccent) : AnyShapeStyle(.primary))
        .background(on ? AnyShapeStyle(.tint) : AnyShapeStyle(.quaternary), in: .rect(cornerRadius: Radius.s))
        .contentShape(.rect)
    }
}

