import SwiftUI

@main
struct StickerItApp: App {
    @State private var library = LibraryStore()
    @State private var router = AppRouter()

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(library)
                .environment(router)
                .onOpenURL { url in
                    router.handle(url, library: library)
                }
                .task {
                    library.load()
                    SoundPlayer.configureSession()
                    MediaStorage.cleanUp()
                }
        }
    }
}

struct RootView: View {
    @Environment(LibraryStore.self) private var library
    @Environment(AppRouter.self) private var router

    var body: some View {
        @Bindable var router = router
        NavigationStack(path: $router.path) {
            LibraryView()
                .navigationDestination(for: UUID.self) { packID in
                    PackDetailView(packID: packID)
                }
        }
        .fullScreenCover(item: $router.createRequest) { request in
            CreateFlowView(request: request) { packID in
                router.createRequest = nil
                if let packID { router.path = [packID] }
            }
            .environment(library)
            .environment(router)
        }
        .alert(
            "Importare il pacchetto?",
            isPresented: Binding(get: { router.pendingImport != nil }, set: { if !$0 { router.pendingImport = nil } }),
            presenting: router.pendingImport
        ) { remote in
            Button("Importa") {
                router.pendingImport = nil
                Task { await router.importPack(from: remote, library: library) }
            }
            Button("Annulla", role: .cancel) {
                router.pendingImport = nil
            }
        } message: { remote in
            Text("Il pacchetto arriva da \(remote.host() ?? "un altro dispositivo"). Importalo solo se l'hai inviato tu dal computer.")
        }
        .overlay {
            if router.isImporting {
                BusyOverlay(title: "Importazione del pacchetto")
            }
        }
        .alert(
            router.message?.title ?? "",
            isPresented: Binding(get: { router.message != nil }, set: { if !$0 { router.message = nil } })
        ) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(router.message?.text ?? "")
        }
    }
}
