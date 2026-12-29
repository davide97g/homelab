import SwiftUI
import UIKit

/// What the TV is doing, and everything that can be asked of it.
@Observable @MainActor
final class Remote {
    private(set) var state: TVState?
    /// Shown for a few seconds at the bottom; nil when all is well.
    private(set) var problem: String?
    private(set) var reachable = true
    private(set) var apps: [TVApp] = []
    private(set) var sites: [Site] = []
    /// The slider while a finger is on it, so polling does not pull it back.
    var volumeDraft: Double?

    struct TVApp: Decodable, Sendable, Identifiable, Hashable { let name: String; let package: String; var id: String { package } }
    struct Site: Decodable, Sendable, Identifiable, Hashable { let id: String; let name: String }

    var isOn: Bool { state?.on == true }

    // MARK: state

    /// Runs while the app is in front.
    func watch() async {
        while !Task.isCancelled {
            await refresh()
            try? await Task.sleep(for: .seconds(reachable ? 3 : 5))
        }
    }

    func refresh() async {
        do {
            let next: TVState = try await API.shared.get("/api/remote")
            if next != state { state = next }
            await RemoteActivity.sync(next, start: UIApplication.shared.applicationState == .active)
            reachable = true
            if next.on, apps.isEmpty { await loadApps() }
        } catch is CancellationError {
        } catch {
            reachable = false
        }
    }

    private struct Lists: Decodable, Sendable { let apps: [TVApp]; let sites: [Site] }
    /// In the order they are reached for; the TV's own tools are left out.
    private static let favourites = ["it.davideghiotto.cinema", "com.netflix.ninja", "com.google.android.youtube.tv",
        "com.amazon.amazonvideo.livingroom", "com.spotify.tv.android", "com.wbd.stream", "it.davideghiotto.cassettetv", "it.davideghiotto.memoriestv"]
    private static let hidden = ["org.droidtv.demome", "org.droidtv.eum", "org.droidtv.nettvrecommender", "it.davideghiotto.cinema.debug"]

    func loadApps() async {
        guard let lists: Lists = try? await API.shared.get("/api/remote/apps") else { return }
        let rank = { (a: TVApp) in Self.favourites.firstIndex(of: a.package) ?? Self.favourites.count }
        apps = lists.apps.filter { !Self.hidden.contains($0.package) }.sorted { (rank($0), $0.name) < (rank($1), $1.name) }
        // the site list can hold the page that the Mini PC tile already shows
        sites = lists.sites
    }

    // MARK: asking

    private var quiet: Task<Void, Never>?
    func say(_ text: String) {
        problem = text
        quiet?.cancel()
        quiet = Task { try? await Task.sleep(for: .seconds(4)); if !Task.isCancelled { problem = nil } }
    }

    func ask(_ path: String, _ body: [String: any Sendable], timeout: TimeInterval = 8) {
        Task {
            do { try await API.shared.call(path, body, timeout: timeout); await refresh() }
            catch is CancellationError {}
            catch { say(error.localizedDescription) }
        }
    }

    /// Keys go one behind the other. While one is on its way a repeat is dropped, so a held
    /// arrow stops when the finger lifts instead of running on.
    private var line: Task<Void, Never>?
    private var waiting = 0
    func key(_ name: String, repeating: Bool = false) {
        if repeating && waiting > 0 { return }
        waiting += 1
        let before = line
        line = Task {
            await before?.value
            do { try await API.shared.key(name) } catch is CancellationError {} catch { say(error.localizedDescription) }
            waiting -= 1
        }
    }

    // MARK: volume

    private var volumeTask: Task<Void, Never>?
    func setVolume(_ value: Double) {
        volumeDraft = value
        volumeTask?.cancel()
        volumeTask = Task {
            try? await Task.sleep(for: .milliseconds(60))   // only where the finger pauses
            if Task.isCancelled { return }
            do { try await API.shared.call("/api/remote/volume", ["current": Int(value)]) }
            catch is CancellationError { return } catch { say(error.localizedDescription) }
            await refresh()
            if !Task.isCancelled { volumeDraft = nil }
        }
    }

    func nudgeVolume(_ by: Int) {
        guard let v = state?.volume else { return }
        setVolume(min(Double(v.max), max(Double(v.min), (volumeDraft ?? Double(v.current)) + Double(by))))
    }

    func toggleMute() {
        guard let v = state?.volume else { return }
        state?.volume?.muted.toggle()
        ask("/api/remote/volume", ["muted": !v.muted])
    }

    // MARK: soundbar

    func soundbar(on: Bool) { state?.soundbar?.on = on; ask("/api/remote/soundbar", ["on": on]) }
    func soundbar(dialogue: Bool) { state?.soundbar?.dialogue = dialogue; ask("/api/remote/soundbar", ["dialogue": dialogue]) }
    func soundbar(tone: String, _ value: Int) {
        switch tone {
        case "bass": state?.soundbar?.bass?.current = value
        case "treble": state?.soundbar?.treble?.current = value
        default: state?.soundbar?.center?.current = value
        }
        ask("/api/remote/soundbar", [tone: value])
    }
    func soundbar(source: String) { ask("/api/remote/soundbar", ["source": source]) }

    // MARK: the rest

    func power() {
        let on = !isOn
        ask("/api/remote/power", ["on": on])
        // a set coming out of standby takes a moment to answer
        if on { Task { for _ in 0..<6 { try? await Task.sleep(for: .seconds(2)); await refresh(); if isOn { break } } } }
    }

    func playPause() {
        if state?.nowPlaying != nil { state?.nowPlaying?.paused.toggle() }
        key("PlayPause")
    }
    func skip(_ seconds: Int) { ask("/api/seek", ["delta": seconds]) }
    func seek(to seconds: Double) { state?.nowPlaying?.position = seconds; ask("/api/seek", ["position": Int(seconds)]) }
    func open(_ app: TVApp) { ask("/api/remote/open", ["package": app.package]) }
    func open(_ site: Site) { ask("/api/remote/open", ["site": site.id], timeout: 15) }
    func openMiniPC() { ask("/api/remote/open", ["miniPc": true], timeout: 15) }
    func light(on: Bool) { state?.ambilight?.on = on; ask("/api/remote/ambilight", ["on": on]) }
    func light(style: String) { state?.ambilight?.style = style; ask("/api/remote/ambilight", ["on": true, "style": style]) }
    func sleep(minutes: Int) { ask("/api/remote/sleep", ["minutes": minutes]) }
}

/// Art from the server, kept by URLCache under the headers the server sends.
struct RemoteImage: View {
    let path: String
    /// Its initial, when there is no picture to show.
    var name: String?
    @State private var image: UIImage?
    @State private var missing = false
    var body: some View {
        ZStack {
            Rectangle().fill(.white.opacity(0.12))
            if missing, let name { Text(name.prefix(1).uppercased()).font(.title.weight(.semibold)) }
            if let image { Image(uiImage: image).resizable().scaledToFill().transition(.opacity) }
        }
        .task(id: path) {
            // the TV hands out icons one by one, and now and then drops a request
            var ready: UIImage?
            for _ in 0..<3 where ready == nil && !Task.isCancelled {
                if let data = try? await API.shared.call(path) { ready = await UIImage(data: data)?.byPreparingForDisplay() }
                if ready == nil { try? await Task.sleep(for: .seconds(1)) }
            }
            if Task.isCancelled { return }
            missing = ready == nil
            withAnimation(.easeOut(duration: 0.2)) { image = ready }
        }
        .accessibilityHidden(true)
    }
}
