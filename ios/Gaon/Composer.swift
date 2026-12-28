import ImageIO
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

/// 입력창: 여러 줄, 사진, 음성, 슬래시 명령, 대기열, 중단. 쓰다 만 글은 채팅마다 남는다.
struct Composer: View {
    let chat: ChatState
    /// "/goal 할 일"을 보냈다. 채팅에 넣지 않고 목표 시작 화면을 연다.
    let startGoal: (String) -> Void
    /// 보내기를 눌렀다. 화면이 맨 아래로 내려간다.
    let sent: () -> Void
    @Environment(GaonModel.self) private var model
    @State private var dictation = Dictation()
    @State private var picks: [PhotosPickerItem] = []
    @State private var problem: String?
    @State private var sends = 0
    @State private var stops = 0
    @Environment(\.dynamicTypeSize) private var type
    @FocusState private var focused: Bool

    /// 서버(server/phone/command.ts)와 같은 한도.
    private static let maxPhotos = 5

    var body: some View {
        let text = model.draft(chat)
        let photos = model.photos(chat)
        let claude = (chat.harness ?? "claude") == "claude"
        let empty = text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && photos.isEmpty
        VStack(alignment: .leading, spacing: Space.s) {
            if claude, let q = slashQuery(text) {
                let plain = model.workspaces.first { $0.connId == chat.connId && $0.workspaceId == chat.workspaceId }?.plain ?? false
                commandList(commandMenu(model.commands[chat.workspaceId] ?? [], q, goal: !plain))
            }
            if let p = problem ?? dictation.problem {
                Text(p).font(.footnote).foregroundStyle(Tone.danger).padding(.horizontal, Space.xs)
                    .onTapGesture { problem = nil; dictation.problem = nil }
            }
            queue
            if !photos.isEmpty { photoStrip(photos) }
            if type.isAccessibilitySize {
                // 글자가 아주 크면 입력칸이 한 줄을 다 쓰고, 버튼은 아래 줄로 내린다.
                input
                HStack(spacing: Space.m) {
                    if claude { photoButton }
                    micButton
                    Spacer(minLength: 0)
                    sendButtons(empty: empty)
                }
            } else {
                HStack(alignment: .bottom, spacing: Space.xs) {
                    if claude { photoButton }
                    input
                    sendButtons(empty: empty)
                }
            }
        }
        .padding(.horizontal, Space.m)
        .padding(.vertical, Space.m)
        .sensoryFeedback(.impact(weight: .light), trigger: sends)
        .onChange(of: picks) { load() }
        .onChange(of: slashQuery(text) != nil, initial: true) { _, typing in if typing { model.askCommands(chat) } }
        .onDisappear { dictation.stop() }
    }

    private var input: some View {
        HStack(alignment: .bottom, spacing: 0) {
            TextField(chat.busy ? "다음 말(대기열에 쌓입니다)" : "메시지", text: Binding(get: { model.draft(chat) }, set: { model.setDraft($0, in: chat) }), axis: .vertical)
                .lineLimit(1...(type.isAccessibilitySize ? 3 : 6))
                .focused($focused)
                .accessibilityLabel("메시지")
                .accessibilityIdentifier("composer")
                .padding(.vertical, Space.l)
                .padding(.leading, Space.l)
            if !type.isAccessibilitySize { micButton }
        }
        .background(Tone.card, in: RoundedRectangle(cornerRadius: Radius.xl))
    }

    private var photoButton: some View {
        PhotosPicker(selection: $picks, maxSelectionCount: Self.maxPhotos, matching: .images) {
            // PhotosPicker의 모양은 메인 액터 밖에서 만들어질 수 있어 iconTap()을 쓰지 않는다.
            Image(systemName: "photo").font(.title3).frame(minWidth: Size.tap, minHeight: Size.tap).contentShape(.rect)
        }
        .dynamicTypeSize(...DynamicTypeSize.accessibility1)
        .accessibilityLabel("사진 붙이기")
    }

    private var micButton: some View {
        Button { toggleDictation() } label: {
            Image(systemName: dictation.listening ? "mic.fill" : "mic")
                .foregroundStyle(dictation.listening ? Tone.danger : Tone.idle)
                .symbolEffect(.pulse, isActive: dictation.listening)
                .iconTap()
        }
        .accessibilityLabel(dictation.listening ? "받아쓰기 끝내기" : "말로 쓰기")
        .sensoryFeedback(.selection, trigger: dictation.listening)
    }

    @ViewBuilder private func sendButtons(empty: Bool) -> some View {
        if chat.busy {
            Button { model.interrupt(chat); stops += 1 } label: { Image(systemName: "stop.circle.fill").font(.title).foregroundStyle(Tone.danger).iconTap() }
                .disabled(model.link != .online)
                .accessibilityLabel("중단")
                .sensoryFeedback(.impact, trigger: stops)
        }
        if !chat.busy || !empty {
            Button { send() } label: { Image(systemName: "arrow.up.circle.fill").font(.title).iconTap() }
                .disabled(empty || model.link != .online)
                .accessibilityLabel(chat.busy ? "대기열에 추가" : "보내기")
        }
    }

    private func send() {
        dictation.stop()
        if (chat.harness ?? "claude") == "claude", let goal = goalQuery(model.draft(chat)) {
            guard model.controlAllowed else { problem = "폰에서 목표를 시작하려면 맥의 가온 설정 → 폰에서 '원격 제어 허용'을 켜세요."; return }
            model.setDraft("", in: chat)
            return startGoal(goal)
        }
        model.sendDraft(in: chat)
        sends += 1
        sent()
    }

    private func toggleDictation() {
        if dictation.listening { return dictation.stop() }
        let base = model.draft(chat)
        Task { await dictation.start { model.setDraft(appendDictation(base, $0), in: chat) } }
    }

    // MARK: 사진

    private func load() {
        guard !picks.isEmpty else { return }
        let items = picks
        picks = []
        problem = nil
        Task {
            for item in items {
                guard model.photos(chat).count < Self.maxPhotos else { problem = "사진은 한 번에 \(Self.maxPhotos)장까지 보낼 수 있습니다."; return }
                guard let raw = try? await item.loadTransferable(type: Data.self), let small = await Self.shrink(raw) else { problem = "읽을 수 없는 사진이 있습니다."; continue }
                model.addPhoto(OutgoingImage(id: UUID(), data: small, mediaType: "image/jpeg"), in: chat)
            }
        }
    }

    /// 긴 변 1568px(Claude가 줄이지 않고 보는 크기) JPEG로 줄인다. 찍은 곳 같은 사진 정보도 함께 빠진다.
    private nonisolated static func shrink(_ raw: Data) async -> Data? {
        guard let src = CGImageSourceCreateWithData(raw as CFData, nil) else { return nil }
        let opts: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceThumbnailMaxPixelSize: 1568]
        guard let image = CGImageSourceCreateThumbnailAtIndex(src, 0, opts as CFDictionary) else { return nil }
        let out = NSMutableData()
        guard let dest = CGImageDestinationCreateWithData(out, UTType.jpeg.identifier as CFString, 1, nil) else { return nil }
        CGImageDestinationAddImage(dest, image, [kCGImageDestinationLossyCompressionQuality: 0.8] as CFDictionary)
        return CGImageDestinationFinalize(dest) ? out as Data : nil
    }

    private func photoStrip(_ photos: [OutgoingImage]) -> some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: Space.m) {
                ForEach(photos) { p in
                    Image(uiImage: UIImage(data: p.data) ?? UIImage()).resizable().scaledToFill().frame(width: Size.photo, height: Size.photo)
                        .clipShape(RoundedRectangle(cornerRadius: Radius.m))
                        .accessibilityLabel("붙인 사진")
                        .overlay(alignment: .topTrailing) {
                            Button { model.removePhoto(p.id, in: chat) } label: {
                                Image(systemName: "xmark.circle.fill").symbolRenderingMode(.palette).foregroundStyle(Tone.onCamera, Tone.cameraShade).padding(Space.xs).contentShape(.rect)
                            }
                            .accessibilityLabel("사진 빼기")
                        }
                }
            }
            .padding(.horizontal, Space.xs)
        }
    }

    // MARK: 슬래시 명령

    @ViewBuilder private func commandList(_ list: [SlashCommand]) -> some View {
        if !list.isEmpty {
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    ForEach(list) { c in
                        Button { model.setDraft("/\(c.name) ", in: chat); focused = true } label: {
                            VStack(alignment: .leading, spacing: Space.xxs) {
                                Text("/\(c.name)").font(Face.cardTitle)
                                if let d = c.description { Text(d).font(.caption).foregroundStyle(.secondary).lineLimit(1) }
                            }
                            .frame(maxWidth: .infinity, minHeight: Size.tap, alignment: .leading)
                            .padding(.horizontal, Space.l)
                            .contentShape(.rect)
                        }
                        .buttonStyle(.plain)
                    }
                }
            }
            .frame(maxHeight: Size.boxTall)
            .fixedSize(horizontal: false, vertical: true)
            .background(Tone.card, in: RoundedRectangle(cornerRadius: Radius.m))
        }
    }

    // MARK: 대기열

    /// 응답이 끝나면 차례로 보낼 말. 응답이 실패로 끝났으면 눌러서 보낸다.
    @ViewBuilder private var queue: some View {
        let items = model.outbox.queue.list(chat.stableKey)
        if !items.isEmpty {
            VStack(alignment: .leading, spacing: Space.xs) {
                HStack {
                    Text("대기 중 \(items.count)개").font(.caption).foregroundStyle(.secondary)
                    Spacer()
                    if !chat.busy { Button("다음 말 보내기") { model.sendQueued(in: chat) }.font(.caption).disabled(model.link != .online) }
                }
                ForEach(Array(items.enumerated()), id: \.offset) { i, m in
                    HStack(spacing: Space.s) {
                        if !m.images.isEmpty { Label("\(m.images.count)", systemImage: "photo").font(.caption).foregroundStyle(.secondary) }
                        Text(m.text.isEmpty ? "사진" : m.text).font(.footnote).lineLimit(1)
                        Spacer(minLength: 0)
                        Button { model.dequeue(at: i, in: chat) } label: { Image(systemName: "xmark").font(.caption).iconTap() }
                            .buttonStyle(.borderless)
                            .accessibilityLabel("대기 중인 메시지 빼기: \(m.text)")
                    }
                }
            }
            .padding(.leading, Space.l)
            .padding(.trailing, Space.s)
            .padding(.vertical, Space.s)
            .background(Tone.card, in: RoundedRectangle(cornerRadius: Radius.m))
        }
    }
}
