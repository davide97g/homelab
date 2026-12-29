import SwiftUI

@main
struct TelecomandoApp: App {
    @State private var remote = Remote()
    @State private var buttons = VolumeButtons()
    @AppStorage("volumeButtons") private var useButtons = true
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(remote)
                .background(VolumeButtons.Silencer(buttons: buttons).frame(width: 1, height: 1).opacity(0.01))
                .task(id: phase) {
                    guard phase == .active else { return buttons.stop() }
                    if useButtons { buttons.start { remote.nudgeVolume($0 * 2) } }
                    await remote.watch()
                }
                .onChange(of: useButtons) { _, on in
                    if on { buttons.start { remote.nudgeVolume($0 * 2) } } else { buttons.stop() }
                }
        }
    }
}

struct RootView: View {
    @Environment(Remote.self) private var remote
    // `-tab 1` opens on a given tab
    @State private var tab = UserDefaults.standard.integer(forKey: "tab")

    var body: some View {
        TabView(selection: $tab) {
            Tab("Telecomando", systemImage: "appletvremote.gen4.fill", value: 0) { RemoteScreen() }
            Tab("App", systemImage: "square.grid.2x2.fill", value: 1) { AppsScreen() }
            Tab("Film", systemImage: "film.fill", value: 2) { FilmsScreen() }
            Tab("Audio e luci", systemImage: "hifispeaker.fill", value: 3) { RoomScreen() }
        }
        .tint(Color(red: 0.86, green: 0.98, blue: 0.45))
        .preferredColorScheme(.dark)
        .overlay(alignment: .top) {
            if let text = remote.problem {
                Text(text).font(.subheadline.weight(.medium)).multilineTextAlignment(.center)
                    .padding(.horizontal, 18).padding(.vertical, 12)
                    .glassEffect(.regular.tint(.red.opacity(0.5)), in: .capsule)
                    .padding(.horizontal, 24)
                    .transition(.move(edge: .top).combined(with: .opacity))
            }
        }
        .animation(.snappy, value: remote.problem)
    }
}

/// The painting on the TV's desktop, darkened enough for white text and a dark room.
struct Pond: View {
    private static let art = Bundle.main.path(forResource: "pond", ofType: "jpg").flatMap(UIImage.init(contentsOfFile:))
    var shade = 0.35
    var body: some View {
        GeometryReader { g in
            ZStack {
                LinearGradient(colors: [Color(red: 0.25, green: 0.48, blue: 0.18), Color(red: 0.03, green: 0.30, blue: 0.36)], startPoint: .top, endPoint: .bottom)
                if let art = Self.art { Image(uiImage: art).resizable().scaledToFill().frame(width: g.size.width, height: g.size.height).clipped() }
                Color(red: 0.01, green: 0.10, blue: 0.13).opacity(shade)
            }
        }
        .ignoresSafeArea()
        .accessibilityHidden(true)
    }
}
