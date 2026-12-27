import SwiftUI
import UIKit

/// 답 하나를 마크다운으로 그린다. 글이 이어서 오는 동안에는 바뀐 덩어리만 다시 그린다.
struct MarkdownView: View, Equatable {
    let text: String

    nonisolated static func == (a: MarkdownView, b: MarkdownView) -> Bool { a.text == b.text }

    var body: some View { BlocksView(blocks: parseMarkdown(text)) }
}

private struct BlocksView: View {
    let blocks: [MarkdownBlock]
    var body: some View {
        VStack(alignment: .leading, spacing: Space.m) {
            ForEach(Array(blocks.enumerated()), id: \.offset) { _, b in BlockView(block: b).equatable() }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

private struct BlockView: View, Equatable {
    let block: MarkdownBlock

    nonisolated static func == (a: BlockView, b: BlockView) -> Bool { a.block == b.block }

    var body: some View {
        switch block {
        case .heading(let level, let text):
            Text(inlineMarkdown(text))
                .font(level == 1 ? .title2.bold() : level == 2 ? .title3.bold() : .headline)
                .padding(.top, Space.xs)
                .textSelection(.enabled)
                .accessibilityAddTraits(.isHeader)
        case .paragraph(let text):
            Text(inlineMarkdown(text)).textSelection(.enabled)
        case .list(let items):
            VStack(alignment: .leading, spacing: Space.s) {
                ForEach(Array(items.enumerated()), id: \.offset) { _, i in ListRow(item: i) }
            }
        case .code(let language, let text):
            CodeBlock(language: language, text: text)
        case .quote(let inner):
            BlocksView(blocks: inner)
                .foregroundStyle(.secondary)
                .padding(.leading, Space.l)
                .overlay(alignment: .leading) { Capsule().fill(.tertiary).frame(width: Size.quoteBar) }
        case .table(let header, let align, let rows):
            TableBlock(header: header, align: align, rows: rows)
        case .rule:
            Divider()
        }
    }
}

private struct ListRow: View {
    let item: MarkdownBlock.Item
    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: Space.m) {
            if let done = item.done {
                Image(systemName: done ? "checkmark.square.fill" : "square")
                    .foregroundStyle(done ? AnyShapeStyle(.tint) : AnyShapeStyle(.secondary))
                    .accessibilityLabel(done ? "끝남" : "아직")
            } else {
                Text(item.marker).foregroundStyle(.secondary).monospacedDigit()
            }
            Text(inlineMarkdown(item.text)).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading)
        }
        .accessibilityElement(children: .combine)
        .padding(.leading, Space.indent(item.depth))
    }
}

/// 코드는 줄을 바꾸지 않고 옆으로 민다.
struct CodeBlock: View {
    let language: String
    let text: String

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text(language.isEmpty ? "코드" : language).font(.caption).foregroundStyle(.secondary)
                Spacer()
                CopyButton(text: text)
            }
            .padding(.leading, Space.l)
            .padding(.trailing, Space.xs)
            Divider()
            ScrollView(.horizontal, showsIndicators: false) {
                Text(verbatim: text).font(Face.code).textSelection(.enabled).fixedSize().padding(Space.l)
            }
        }
        .background(Tone.card, in: RoundedRectangle(cornerRadius: Radius.m))
        .overlay { RoundedRectangle(cornerRadius: Radius.m).strokeBorder(Tone.line) }
    }
}

struct CopyButton: View {
    let text: String
    @State private var copied = 0
    @State private var shown = false

    var body: some View {
        Button {
            UIPasteboard.general.string = text
            copied += 1
            shown = true
        } label: {
            Label(shown ? "복사됨" : "복사", systemImage: shown ? "checkmark" : "doc.on.doc").font(.caption).padding(Space.m).contentShape(.rect)
        }
        .buttonStyle(.borderless)
        .sensoryFeedback(.success, trigger: copied)
        .task(id: copied) {
            guard shown else { return }
            try? await Task.sleep(for: .seconds(1.5))
            if !Task.isCancelled { shown = false }
        }
    }
}

private struct TableBlock: View {
    let header: [String]
    let align: [MarkdownBlock.Align]
    let rows: [[String]]

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            Grid(horizontalSpacing: 0, verticalSpacing: 0) {
                row(header, bold: true).background(Tone.card)
                ForEach(Array(rows.enumerated()), id: \.offset) { _, r in
                    Divider()
                    row(r, bold: false)
                }
            }
            .fixedSize(horizontal: true, vertical: true)
            .clipShape(RoundedRectangle(cornerRadius: Radius.s))
            .overlay { RoundedRectangle(cornerRadius: Radius.s).strokeBorder(Tone.line) }
        }
    }

    private func row(_ cells: [String], bold: Bool) -> some View {
        GridRow {
            ForEach(Array(cells.enumerated()), id: \.offset) { i, c in
                Text(inlineMarkdown(c))
                    .font(.subheadline.weight(bold ? .semibold : .regular))
                    .textSelection(.enabled)
                    .frame(maxWidth: Size.tableCell, alignment: alignment(i))
                    .gridColumnAlignment(i < align.count && align[i] == .trailing ? .trailing : i < align.count && align[i] == .center ? .center : .leading)
                    .padding(.horizontal, Space.m)
                    .padding(.vertical, Space.s)
            }
        }
    }

    private func alignment(_ i: Int) -> Alignment {
        guard i < align.count else { return .leading }
        return switch align[i] { case .leading: .leading; case .center: .center; case .trailing: .trailing }
    }
}
