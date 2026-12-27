import SwiftTerm
import SwiftUI

/// SwiftTerm 화면을 SwiftUI에 올린다. SwiftTerm을 쓰는 곳은 이 파일뿐이다.
/// 셸 없이 화면만 쓴다: 글자는 맥에서 오고(controller.feed), 친 키는 맥으로 간다(controller.input).
/// check.sh는 SwiftTerm 없이 타입체크하므로 이 파일 대신 Tests/TerminalSurfaceStub.swift를 쓴다. 겉모양을 바꾸면 거기도 맞춘다.
struct TerminalSurface: UIViewRepresentable {
    let controller: TerminalController
    let fontSize: CGFloat
    let palette: TerminalPalette

    func makeCoordinator() -> Coordinator { Coordinator(controller) }

    func makeUIView(context: Context) -> Emulator {
        let view = Emulator(frame: .zero, font: Self.font(fontSize))
        view.terminalDelegate = context.coordinator
        // 키 줄은 화면 아래에 따로 그린다(TerminalView.swift).
        view.inputAccessoryView = nil
        view.accessibilityLabel = "터미널"
        apply(view, context.coordinator)
        context.coordinator.attach(view)
        return view
    }

    func updateUIView(_ view: Emulator, context: Context) {
        if view.font.pointSize != fontSize { view.font = Self.font(fontSize) }
        apply(view, context.coordinator)
    }

    static func dismantleUIView(_ view: Emulator, coordinator: Coordinator) { coordinator.detach(view) }

    private static func font(_ size: CGFloat) -> UIFont { .monospacedSystemFont(ofSize: size, weight: .regular) }

    private func apply(_ view: Emulator, _ coordinator: Coordinator) {
        guard coordinator.palette != palette else { return }
        coordinator.palette = palette
        view.installColors(palette.ansi.map { SwiftTerm.Color(red8: UInt16($0 >> 16 & 255), green8: UInt16($0 >> 8 & 255), blue8: UInt16($0 & 255)) })
        view.nativeBackgroundColor = Self.color(palette.background)
        view.nativeForegroundColor = Self.color(palette.foreground)
        view.caretColor = Self.color(palette.foreground)
        view.caretTextColor = Self.color(palette.background)
    }

    private static func color(_ hex: UInt32) -> UIColor {
        UIColor(red: CGFloat(hex >> 16 & 255) / 255, green: CGFloat(hex >> 8 & 255) / 255, blue: CGFloat(hex & 255) / 255, alpha: 1)
    }

    final class Emulator: SwiftTerm.TerminalView {
        /// 지난 출력을 다시 그리는 중. 그 안에 든 물음(커서 위치·터미널 종류)은 이미 답한 것이라 셸에 또 답하지 않는다.
        nonisolated(unsafe) var replaying = false

        nonisolated override func send(source: Terminal, data: ArraySlice<UInt8>) {
            if !replaying { super.send(source: source, data: data) }
        }
    }

    @MainActor
    final class Coordinator: NSObject, TerminalViewDelegate {
        private let controller: TerminalController
        var palette: TerminalPalette?

        init(_ controller: TerminalController) { self.controller = controller }

        func attach(_ view: Emulator) {
            controller.feed = { [weak view] text, replay in
                guard let view else { return }
                if replay {
                    view.replaying = true
                    view.feed(text: "\u{18}\u{1b}c\u{1b}[3J") // 하던 시퀀스를 끊고, 처음 상태로, 지난 줄까지 지운다.
                }
                view.feed(text: text)
                view.replaying = false
            }
            controller.press = { [weak view] key in
                guard let view else { return }
                switch key {
                case .text(let t): view.send(txt: t)
                case .up: view.sendKeyUp()
                case .down: view.sendKeyDown()
                case .left: view.sendKeyLeft()
                case .right: view.sendKeyRight()
                case .paste: view.paste(nil)
                case .hideKeyboard: _ = view.isFirstResponder ? view.resignFirstResponder() : view.becomeFirstResponder()
                }
            }
            controller.setControl = { [weak view] on in view?.controlModifier = on }
            controller.focus = { [weak view] in _ = view?.becomeFirstResponder() }
            NotificationCenter.default.addObserver(self, selector: #selector(controlReset), name: .terminalViewControlModifierReset, object: view)
        }

        func detach(_ view: Emulator) {
            controller.feed = nil
            controller.press = nil
            controller.setControl = nil
            controller.focus = nil
            NotificationCenter.default.removeObserver(self)
            view.updateUiClosed()
        }

        /// Ctrl은 다음 한 글자에만 먹는다.
        @objc private func controlReset() { controller.control = false }

        func sizeChanged(source: SwiftTerm.TerminalView, newCols: Int, newRows: Int) { controller.sized(newCols, newRows) }
        func send(source: SwiftTerm.TerminalView, data: ArraySlice<UInt8>) { controller.input(String(decoding: data, as: UTF8.self)) }
        func requestOpenLink(source: SwiftTerm.TerminalView, request: TerminalLinkRequest) { controller.link = webLink(request.link) }
        func setTerminalTitle(source: SwiftTerm.TerminalView, title: String) {}
        func hostCurrentDirectoryUpdate(source: SwiftTerm.TerminalView, directory: String?) {}
        func scrolled(source: SwiftTerm.TerminalView, position: Double) {}
        func rangeChanged(source: SwiftTerm.TerminalView, startY: Int, endY: Int) {}
        // 셸의 프로그램이 폰의 클립보드를 읽거나 바꾸지 못하게 둔다(SwiftTerm 기본값과 같다).
        func clipboardCopy(source: SwiftTerm.TerminalView, content: Data) {}
        func clipboardRead(source: SwiftTerm.TerminalView) -> Data? { nil }
    }
}
