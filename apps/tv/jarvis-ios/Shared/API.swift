import Foundation

/// jarvis-server on the mini PC. It holds the TV's credentials; the phone only knows its name.
actor API {
    static let shared = API()

    /// The router's name for the mini PC first (it follows the address), then the address.
    private static let hosts: [String] = {
        // `-host http://localhost:8787` when run from Xcode against a tunnel
        if let own = UserDefaults.standard.string(forKey: "host") { return [own] }
        #if targetEnvironment(simulator)
        // iOS restarts the app by itself for the Lock Screen controls, without a test's
        // arguments: a simulator must never fall back to the real TV.
        return ["http://127.0.0.1:8798"]
        #else
        return ["http://debian.fritz.box:8787", "http://192.168.15.126:8787"]
        #endif
    }()

    private var base: URL?
    private let session: URLSession = {
        let c = URLSessionConfiguration.default
        c.timeoutIntervalForRequest = 8
        c.waitsForConnectivity = false
        c.allowsCellularAccess = false
        return URLSession(configuration: c)
    }()

    struct Failure: LocalizedError {
        let errorDescription: String?
        init(_ text: String) { errorDescription = text }
    }

    private func find() async throws -> URL {
        if let base { return base }
        for host in Self.hosts {
            guard let url = URL(string: host) else { continue }
            var probe = URLRequest(url: url.appending(path: "healthz"))
            probe.timeoutInterval = 2.5
            if let (_, res) = try? await session.data(for: probe), (res as? HTTPURLResponse)?.statusCode == 200 {
                base = url
                return url
            }
        }
        throw Failure("Non trovo il mini PC. Il telefono è sul Wi-Fi di casa?")
    }

    func url(_ path: String) async -> URL? {
        guard let base = try? await find() else { return nil }
        return URL(string: path, relativeTo: base)?.absoluteURL
    }

    @discardableResult
    func call(_ path: String, _ body: [String: any Sendable]? = nil, timeout: TimeInterval = 8) async throws -> Data {
        var req = URLRequest(url: URL(string: path, relativeTo: try await find())!)
        req.timeoutInterval = timeout
        if let body {
            req.httpMethod = "POST"
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = try JSONSerialization.data(withJSONObject: body)
        }
        let data: Data, res: URLResponse
        do { (data, res) = try await session.data(for: req) } catch let e as URLError {
            if e.code == .cancelled { throw CancellationError() }
            base = nil      // look for it again next time: the Wi-Fi may have changed
            throw Failure("Il mini PC non risponde.")
        }
        guard (res as? HTTPURLResponse)?.statusCode == 200 else {
            let told = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["error"] as? String
            throw Failure(told ?? "Non ha funzionato.")
        }
        return data
    }

    func get<T: Decodable & Sendable>(_ path: String) async throws -> T {
        try JSONDecoder().decode(T.self, from: try await call(path))
    }

    func key(_ name: String) async throws { try await call("/api/key", ["key": name]) }
}

struct TVState: Decodable, Sendable, Equatable {
    struct Volume: Decodable, Sendable, Equatable { var current: Int; var min: Int; var max: Int; var muted: Bool }
    struct Soundbar: Decodable, Sendable, Equatable {
        struct Tone: Decodable, Sendable, Equatable { var current: Int; var min: Int; var max: Int; var step: Int }
        var signedIn: Bool; var on: Bool?; var dialogue: Bool?; var bass: Tone?; var treble: Tone?; var center: Tone?; var source: String?
    }
    struct Ambilight: Decodable, Sendable, Equatable { var on: Bool; var style: String? }
    struct App: Decodable, Sendable, Equatable { var package: String; var name: String? }
    struct Playing: Decodable, Sendable, Equatable {
        var id: String; var name: String; var year: Int?; var paused: Bool; var position: Double?; var duration: Double?
    }
    var on: Bool
    var volume: Volume?
    var ambilight: Ambilight?
    var soundbar: Soundbar?
    var app: App?
    var nowPlaying: Playing?
    var miniPc: Bool
    var sleepAt: Double?
}
