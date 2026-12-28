import SwiftUI

struct SettingsWindowView: View {
    static let sceneID = "settings"

    @Bindable var navigator: SettingsNavigator

    @Environment(IntellisenseStatus.self) private var intellisense
    @Environment(ModelSettings.self) private var settings
    @Environment(RuntimeReadiness.self) private var runtime
    @State private var headerVisibility = PaneHeaderVisibility()

    var body: some View {
        NavigationSplitView(columnVisibility: .constant(.all)) {
            SettingsSidebar(navigator: navigator)
                .navigationSplitViewColumnWidth(215)
        } detail: {
            RetainedSettingsPanes(selection: navigator.destination)
                .navigationTitle(Text(navigator.destination.title))
                .toolbar(removing: headerVisibility.isVisible(navigator.destination) ? .title : nil)
                .toolbar {
                    ToolbarItem(placement: .navigation) {
                        BackForwardControl(navigator: navigator)
                    }
                }
                .safeAreaInset(edge: .bottom, spacing: 0) {
                    if navigator.destination.hasUnconnectedSettings {
                        ScaffoldNotice()
                    }
                }
                .environment(\.settingsReveal, reveal)
                .environment(headerVisibility)
        }
        .environment(navigator)
        .frame(width: 715)
        .frame(minHeight: 520, idealHeight: 680, maxHeight: .infinity)
        .focusedSceneValue(
            \.settingsHistory,
            SettingsHistoryActions(
                canGoBack: navigator.canGoBack,
                canGoForward: navigator.canGoForward,
                navigator: navigator
            )
        )
        .onOpenURL { url in
            navigator.handle(url)
        }
        .onAppear {
            settings.reload()
            runtime.check()
            if navigator.destination == .tools { checkIntellisense() }
        }
        .onDisappear {
            settings.cancel()
            runtime.cancel()
            intellisense.cancel()
        }
        .onChange(of: navigator.destination) { _, destination in
            if destination == .models { settings.reload() }
            if destination == .general || destination == .sesh { runtime.check() }
            if destination == .tools { checkIntellisense() }
        }
        .modifier(ModelSettingsAlert(settings: settings))
        .alert(
            "Pico Can’t Open This Link",
            isPresented: $navigator.isShowingRejectedLink,
            presenting: navigator.rejectedLink
        ) { _ in
            Button("OK") {}
        } message: { link in
            Text("“\(link.absoluteString)” doesn’t name a pane or setting in Pico.")
        }
    }

    private var reveal: SettingsReveal? {
        navigator.revealedItem.map { SettingsReveal(item: $0, openCount: navigator.openCount) }
    }

    private func checkIntellisense() {
        intellisense.check(for: settings.snapshot?.item.intellisensePath)
    }
}
