import Observation
import StickerKit
import SwiftUI

enum CreateRoute: Hashable {
    case youtube
    case editor
    case result
}

/// What opens the creation flow: nothing yet, or media shared from another app.
struct CreateRequest: Identifiable {
    let id = UUID()
    var media: ImportedMedia?
    var packID: UUID?
}

@MainActor
@Observable
final class CreateFlowModel {
    var path: [CreateRoute] = []
    private(set) var editor: EditorModel?
    private(set) var result: ComposedSticker?

    func openEditor(with media: ImportedMedia) {
        editor = EditorModel(media: media)
        result = nil
        if let index = path.firstIndex(of: .youtube) {
            path = Array(path.prefix(index)) + [.editor]
        } else {
            path = [.editor]
        }
    }

    func showResult(_ sticker: ComposedSticker) {
        result = sticker
        path.append(.result)
    }
}

struct CreateFlowView: View {
    let request: CreateRequest
    var onFinish: (UUID?) -> Void

    @State private var flow = CreateFlowModel()

    var body: some View {
        NavigationStack(path: $flow.path) {
            SourcePickerView(onMedia: { flow.openEditor(with: $0) }, onYouTube: { flow.path.append(.youtube) }, onCancel: { onFinish(nil) })
                .navigationDestination(for: CreateRoute.self) { route in
                    switch route {
                    case .youtube:
                        YouTubeImportView(onMedia: { flow.openEditor(with: $0) })
                    case .editor:
                        if let editor = flow.editor {
                            EditorView(model: editor, onComposed: { flow.showResult($0) })
                        }
                    case .result:
                        if let result = flow.result {
                            ResultView(
                                sticker: result,
                                title: flow.editor?.title,
                                preferredPackID: request.packID,
                                onSaved: { onFinish($0) }
                            )
                        }
                    }
                }
        }
        .onAppear {
            if let media = request.media, flow.editor == nil {
                flow.openEditor(with: media)
            }
        }
    }
}
