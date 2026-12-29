import AppIntents

// What Control Center, the Home Screen widget, the Action button and Siri can do without opening the app.

struct PlayPauseIntent: AppIntent {
    static let title: LocalizedStringResource = "Pausa o riprendi la TV"
    func perform() async throws -> some IntentResult { try await API.shared.key("PlayPause"); return .result() }
}

struct MuteIntent: AppIntent {
    static let title: LocalizedStringResource = "Togli o rimetti l’audio della TV"
    func perform() async throws -> some IntentResult { try await API.shared.call("/api/remote/volume", ["toggleMute": true]); return .result() }
}

struct VolumeUpIntent: AppIntent {
    static let title: LocalizedStringResource = "Alza il volume della TV"
    func perform() async throws -> some IntentResult { try await API.shared.call("/api/remote/volume", ["delta": 2]); return .result() }
}

struct VolumeDownIntent: AppIntent {
    static let title: LocalizedStringResource = "Abbassa il volume della TV"
    func perform() async throws -> some IntentResult { try await API.shared.call("/api/remote/volume", ["delta": -2]); return .result() }
}

struct SoundbarPowerIntent: AppIntent {
    static let title: LocalizedStringResource = "Accendi o spegni la soundbar"
    func perform() async throws -> some IntentResult {
        let now: TVState = try await API.shared.get("/api/remote")
        try await API.shared.call("/api/remote/soundbar", ["on": now.soundbar?.on != true])
        return .result()
    }
}

struct PowerIntent: AppIntent {
    static let title: LocalizedStringResource = "Accendi o spegni la TV"
    func perform() async throws -> some IntentResult {
        let now: TVState = try await API.shared.get("/api/remote")
        try await API.shared.call("/api/remote/power", ["on": !now.on])
        return .result()
    }
}
