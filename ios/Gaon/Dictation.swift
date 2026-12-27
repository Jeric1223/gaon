import AVFoundation
import Observation
import Speech

/// 말을 글로 받아쓴다. 기기가 지원하면 소리를 밖으로 보내지 않고 기기 안에서 푼다.
@MainActor @Observable
final class Dictation {
    private(set) var listening = false
    /// 쓸 수 없는 이유. 화면이 보이고 지운다.
    var problem: String?

    @ObservationIgnored private var mic: Microphone?
    @ObservationIgnored private var starting = false
    @ObservationIgnored private var task: SFSpeechRecognitionTask?
    /// 멈춘 뒤에 늦게 온 결과를 버리려고 센다.
    @ObservationIgnored private var turn = 0

    /// heard는 이번에 들은 말 전체를 바뀔 때마다 받는다.
    func start(_ heard: @escaping @MainActor (String) -> Void) async {
        guard !listening, !starting else { return }
        starting = true
        defer { starting = false }
        problem = nil
        turn += 1
        let mine = turn
        guard await Self.allowSpeech(), await AVAudioApplication.requestRecordPermission() else {
            problem = "설정 → 가온에서 마이크와 음성 인식을 허용해 주세요."
            return
        }
        guard let recognizer = SFSpeechRecognizer(locale: Locale(identifier: "ko-KR")), recognizer.isAvailable else {
            problem = "지금은 음성 인식을 쓸 수 없습니다."
            return
        }
        let request = SFSpeechAudioBufferRecognitionRequest()
        request.shouldReportPartialResults = true
        request.addsPunctuation = true
        request.requiresOnDeviceRecognition = recognizer.supportsOnDeviceRecognition
        let mic = Microphone(request)
        guard await mic.start() else {
            problem = "마이크를 켜지 못했습니다."
            return
        }
        // 켜는 사이에 화면을 떠났거나 메시지를 보냈다.
        guard turn == mine else { return mic.stop() }
        self.mic = mic
        listening = true
        task = Self.recognize(recognizer, request) { [weak self] text, ended in
            guard let self, self.turn == mine else { return }
            if let text { heard(text) }
            if ended { self.stop() }
        }
    }

    func stop() {
        turn += 1
        guard listening else { return }
        listening = false
        mic?.stop()
        task?.cancel()
        mic = nil
        task = nil
    }

    // 아래 콜백은 메인이 아닌 스레드에서 불린다. 메인 액터에 묶인 클로저로 넘기면 앱이 죽으므로 여기서 만든다.

    private nonisolated static func allowSpeech() async -> Bool {
        await withCheckedContinuation { c in SFSpeechRecognizer.requestAuthorization { c.resume(returning: $0 == .authorized) } }
    }

    private nonisolated static func recognize(_ r: SFSpeechRecognizer, _ request: SFSpeechAudioBufferRecognitionRequest, _ done: @escaping @MainActor (String?, Bool) -> Void) -> SFSpeechRecognitionTask {
        r.recognitionTask(with: request) { result, error in
            let text = result?.bestTranscription.formattedString
            let ended = error != nil || result?.isFinal == true
            Task { @MainActor in done(text, ended) }
        }
    }
}

/// 마이크 소리를 인식 요청에 넣는다. 켜고 끄는 일은 오래 걸릴 수 있어 화면 스레드 밖에서 차례로 한다.
private final class Microphone: @unchecked Sendable {
    private static let queue = DispatchQueue(label: "gaon.microphone")
    private let request: SFSpeechAudioBufferRecognitionRequest
    /// queue에서만 만진다.
    private var engine: AVAudioEngine?

    init(_ request: SFSpeechAudioBufferRecognitionRequest) { self.request = request }

    func start() async -> Bool {
        await withCheckedContinuation { c in Self.queue.async { c.resume(returning: self.open()) } }
    }

    func stop() { Self.queue.async { self.close() } }

    private func open() -> Bool {
        do {
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.record, mode: .measurement, options: .duckOthers)
            try session.setActive(true, options: .notifyOthersOnDeactivation)
            let engine = AVAudioEngine()
            let node = engine.inputNode
            let format = node.outputFormat(forBus: 0)
            // 마이크가 없으면 0이고, 그대로 붙이면 앱이 죽는다.
            guard format.sampleRate > 0, format.channelCount > 0 else { close(); return false }
            let request = request
            node.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in request.append(buffer) }
            self.engine = engine
            engine.prepare()
            try engine.start()
            return true
        } catch {
            close()
            return false
        }
    }

    private func close() {
        engine?.stop()
        engine?.inputNode.removeTap(onBus: 0)
        engine = nil
        request.endAudio()
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }
}
