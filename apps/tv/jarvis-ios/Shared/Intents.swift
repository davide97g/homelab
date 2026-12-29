import AppIntents
import WidgetKit

// What the Lock Screen, Control Center, the widgets, the Action button and Siri can do without
// opening the app. They run in the app's own process (LiveActivityIntent), which is the only
// one allowed to change the Lock Screen controls.

private func send(_ path: String, _ body: [String: any Sendable]) async throws {
    try await API.shared.call(path, body)
    await showWhatChanged()
}

/// Every place that shows the volume or the title, after a button was pressed anywhere.
private func showWhatChanged() async {
    if let state: TVState = try? await API.shared.get("/api/remote") { await RemoteActivity.sync(state, start: false) }
    WidgetCenter.shared.reloadAllTimelines()
}

struct PlayPauseIntent: LiveActivityIntent {
    static let title: LocalizedStringResource = "Pausa o riprendi la TV"
    func perform() async throws -> some IntentResult { try await API.shared.key("PlayPause"); return .result() }
}

struct MuteIntent: LiveActivityIntent {
    static let title: LocalizedStringResource = "Togli o rimetti l’audio della TV"
    func perform() async throws -> some IntentResult { try await send("/api/remote/volume", ["toggleMute": true]); return .result() }
}

struct VolumeUpIntent: LiveActivityIntent {
    static let title: LocalizedStringResource = "Alza il volume della TV"
    func perform() async throws -> some IntentResult { try await send("/api/remote/volume", ["delta": 3]); return .result() }
}

struct VolumeDownIntent: LiveActivityIntent {
    static let title: LocalizedStringResource = "Abbassa il volume della TV"
    func perform() async throws -> some IntentResult { try await send("/api/remote/volume", ["delta": -3]); return .result() }
}

struct SoundbarPowerIntent: LiveActivityIntent {
    static let title: LocalizedStringResource = "Accendi o spegni la soundbar"
    func perform() async throws -> some IntentResult {
        let now: TVState = try await API.shared.get("/api/remote")
        try await send("/api/remote/soundbar", ["on": now.soundbar?.on != true])
        return .result()
    }
}

struct PowerIntent: LiveActivityIntent {
    static let title: LocalizedStringResource = "Accendi o spegni la TV"
    func perform() async throws -> some IntentResult {
        let now: TVState = try await API.shared.get("/api/remote")
        try await API.shared.call("/api/remote/power", ["on": !now.on], timeout: 20)
        if now.on { await RemoteActivity.stop() } else {
            // a set coming out of standby takes a few seconds to answer
            for _ in 0..<5 {
                try? await Task.sleep(for: .seconds(2))
                if let s: TVState = try? await API.shared.get("/api/remote"), s.on { await RemoteActivity.sync(s, start: true); break }
            }
        }
        WidgetCenter.shared.reloadAllTimelines()
        return .result()
    }
}
