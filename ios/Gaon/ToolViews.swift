import SwiftUI

/// 이어진 도구 호출. 하나면 그대로, 여럿이면 접힌 한 줄로 묶는다.
struct ToolRun: View {
    let calls: [ToolCall]
    let chat: ChatState
    @State private var open = false

    var body: some View {
        if calls.count == 1 {
            ToolRow(call: calls[0], chat: chat)
        } else {
            let last = calls.last { $0.running } ?? calls[calls.count - 1]
            let failed = calls.filter(\.failed).count
            VStack(alignment: .leading, spacing: 0) {
                Button { withAnimation(.snappy) { open.toggle() } } label: {
                    HStack(spacing: Space.m) {
                        ToolIcon(running: calls.contains(where: \.running), failed: false)
                        Text("도구 \(calls.count)개").fontWeight(.medium)
                        Text(failed > 0 ? "\(failed)개 실패" : "\(last.label) \(last.summary)")
                            .foregroundStyle(failed > 0 ? AnyShapeStyle(Tone.danger) : AnyShapeStyle(.secondary)).lineLimit(1).truncationMode(.tail)
                        Spacer(minLength: 0)
                        Chevron(open: open)
                    }
                    .font(.footnote)
                    .frame(minHeight: Size.row)
                    .contentShape(.rect)
                }
                .buttonStyle(.plain)
                .accessibilityElement(children: .combine)
                .accessibilityHint(open ? "접기" : "펼쳐서 하나씩 보기")
                if open {
                    VStack(alignment: .leading, spacing: 0) { ForEach(calls) { ToolRow(call: $0, chat: chat) } }.padding(.leading, Space.l)
                }
            }
        }
    }
}

/// 도구 호출 한 줄. 누르면 맥에서 입력과 결과를 받아 보인다.
private struct ToolRow: View {
    let call: ToolCall
    let chat: ChatState
    @Environment(GaonModel.self) private var model
    @State private var open = false

    var body: some View {
        VStack(alignment: .leading, spacing: Space.m) {
            Button { withAnimation(.snappy) { open.toggle() } } label: {
                HStack(spacing: Space.m) {
                    ToolIcon(running: call.running, failed: call.failed)
                    Text(call.label).fontWeight(.medium).lineLimit(1).layoutPriority(1)
                    Text(call.summary).foregroundStyle(.secondary).lineLimit(1).truncationMode(.tail)
                    Spacer(minLength: 0)
                    if call.toolId != nil { Chevron(open: open) }
                }
                .font(.footnote)
                .frame(minHeight: Size.row)
                .contentShape(.rect)
            }
            .buttonStyle(.plain)
            .disabled(call.toolId == nil)
            .accessibilityElement(children: .combine)
            .accessibilityHint(open ? "접기" : "입력과 결과 보기")
            if open, let id = call.toolId {
                ToolDetailView(detail: model.toolDetails[GaonModel.toolKey(chat.id, id)], running: call.running)
                    // 펼쳤을 때, 그리고 도는 중에 펼쳐 둔 도구가 끝났을 때 받는다.
                    .task(id: "\(call.status) \(model.link == .online)") { if model.link == .online { model.askTool(id, in: chat) } }
            }
        }
    }
}

private struct ToolDetailView: View {
    let detail: ToolDetail?
    @Environment(GaonModel.self) private var model
    let running: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: Space.m) {
            if let d = detail {
                if d.missing {
                    note("오래된 기록이라 맥에도 남아 있지 않습니다.")
                } else {
                    if let input = d.input { section("입력", input) }
                    if d.hidden { note("팩 데이터라 결과는 맥에서만 볼 수 있습니다.") }
                    else if let output = d.output { section("결과", output) }
                    else { note(running ? "아직 도는 중입니다." : "결과가 비어 있습니다.") }
                }
            } else {
                if let why = model.errors["chat.tool"] { note("받지 못했습니다: \(why). 접었다 펴면 다시 묻습니다.") }
                else if model.link != .online { note("맥과 끊겨 받지 못했습니다. 다시 붙으면 받습니다.") }
                else { HStack(spacing: Space.m) { ProgressView().controlSize(.small); Text("맥에서 받는 중").font(.footnote).foregroundStyle(.secondary) } }
            }
        }
        .padding(.bottom, Space.m)
    }

    private func note(_ t: String) -> some View { Text(t).font(.footnote).foregroundStyle(.secondary) }

    private func section(_ title: String, _ text: String) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack { Text(title).font(.caption).foregroundStyle(.secondary); Spacer(); CopyButton(text: text) }.padding(.leading, Space.m)
            ScrollView {
                Text(verbatim: text).font(Face.codeSmall).textSelection(.enabled)
                    .frame(maxWidth: .infinity, alignment: .leading).padding([.horizontal, .bottom], Space.m)
            }
            .boxHeight(Size.boxTall)
        }
        .background(Tone.card, in: RoundedRectangle(cornerRadius: Radius.s))
    }
}

private struct ToolIcon: View {
    let running: Bool
    let failed: Bool
    var body: some View {
        Group {
            if running { ProgressView().controlSize(.mini).accessibilityLabel("실행 중") }
            else if failed { Image(systemName: "xmark.circle.fill").foregroundStyle(Tone.danger).accessibilityLabel("실패") }
            else { Image(systemName: "checkmark.circle").foregroundStyle(.secondary).accessibilityLabel("끝남") }
        }
        .frame(minWidth: Size.icon)
    }
}

private struct Chevron: View {
    let open: Bool
    var body: some View {
        Image(systemName: "chevron.right").font(.caption2).foregroundStyle(.tertiary).rotationEffect(.degrees(open ? 90 : 0)).accessibilityHidden(true)
    }
}
