import AuthenticationServices
import SwiftUI

struct AppsScreen: View {
    @Environment(Remote.self) private var remote
    private let columns = [GridItem(.adaptive(minimum: 92), spacing: 14)]

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 26) {
                    if !remote.isOn {
                        Text(remote.reachable ? "Accendi la TV per aprire le app." : "Non trovo il mini PC. Sei sul Wi-Fi di casa?").foregroundStyle(.white.opacity(0.85))
                    }
                    if !remote.apps.isEmpty {
                        section("Da casa") {
                            tile("Mini PC", action: remote.openMiniPC) { ZStack { Color(red: 0.16, green: 0.10, blue: 0.18); Image(systemName: "display").font(.title.weight(.medium)) } }
                            ForEach(remote.sites) { site in
                                tile(site.name) { remote.open(site) } art: { RemoteImage(path: "/api/sites/\(site.id)/icon", name: site.name) }
                            }
                        }
                        section("Sulla TV") {
                            ForEach(remote.apps) { app in
                                tile(app.name, front: remote.state?.app?.package == app.package) { remote.open(app) } art: { RemoteImage(path: "/api/remote/apps/\(app.package)/icon", name: app.name) }
                            }
                        }
                    }
                }
                .padding(.horizontal, 16).padding(.bottom, 24)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .background(Pond(shade: 0.62))
            .navigationTitle("App")
            .refreshable { await remote.loadApps() }
        }
        .foregroundStyle(.white)
    }

    private func section(_ title: String, @ViewBuilder _ content: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(title).font(.title3.weight(.semibold))
            LazyVGrid(columns: columns, spacing: 18, content: content)
        }
    }

    private func tile(_ name: String, front: Bool = false, action: @escaping () -> Void, @ViewBuilder art: () -> some View) -> some View {
        Button(action: action) {
            VStack(spacing: 7) {
                art().frame(width: 76, height: 76).clipShape(.rect(cornerRadius: 18))
                    .overlay { if front { RoundedRectangle(cornerRadius: 21).strokeBorder(.white, lineWidth: 3).padding(-4) } }
                Text(name).font(.footnote.weight(.medium)).lineLimit(1)
            }
            .frame(maxWidth: .infinity)
        }
        .buttonStyle(Press()).disabled(!remote.isOn)
        .accessibilityLabel(front ? "\(name), aperta" : name)
    }
}

struct FilmsScreen: View {
    @Environment(Remote.self) private var remote
    struct Resume: Decodable, Sendable, Identifiable {
        let id: String, title: String, year: Int?, durationSeconds: Double?, positionSeconds: Double?, image: String?
    }
    struct Hit: Decodable, Sendable, Identifiable { let id: String, name: String, year: Int?, type: String }
    private struct Showcase: Decodable, Sendable { let items: [Resume] }
    private struct Results: Decodable, Sendable { let results: [Hit] }

    @State private var items: [Resume] = []
    @State private var hits: [Hit] = []
    @State private var query = ""
    @State private var searched = ""
    @State private var starting: String?

    var body: some View {
        NavigationStack {
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 16) {
                    if query.isEmpty { ForEach(items) { card($0) } }
                    else if hits.isEmpty, searched == query { Text("Niente con “\(query)” in libreria.").foregroundStyle(.white.opacity(0.85)) }
                    else { ForEach(hits) { row($0) } }
                }
                .padding(.horizontal, 16).padding(.bottom, 24)
            }
            .background(Pond(shade: 0.62))
            .navigationTitle("Film")
            .searchable(text: $query, prompt: "Film e serie")
            .task { await load() }
            .refreshable { await load() }
            .task(id: query) {
                guard !query.isEmpty else { hits = []; return }
                try? await Task.sleep(for: .milliseconds(300))
                guard !Task.isCancelled, let q = query.addingPercentEncoding(withAllowedCharacters: .alphanumerics) else { return }
                if let r: Results = try? await API.shared.get("/api/search?q=\(q)"), !Task.isCancelled { hits = r.results; searched = query }
            }
        }
        .foregroundStyle(.white)
    }

    private func load() async { if let s: Showcase = try? await API.shared.get("/api/showcase") { items = s.items } }

    /// Opening the player from cold takes the TV up to half a minute.
    private func play(_ id: String) {
        guard starting == nil else { return }
        starting = id
        Task {
            do { try await API.shared.call("/api/play", ["itemId": id], timeout: 40); await remote.refresh() }
            catch { remote.say(error.localizedDescription) }
            starting = nil
        }
    }

    private func card(_ f: Resume) -> some View {
        Button { play(f.id) } label: {
            Color.clear.aspectRatio(16 / 9, contentMode: .fit)
                .overlay { if let image = f.image { RemoteImage(path: image + "&w=960") } }
                .overlay(alignment: .bottomLeading) {
                    VStack(alignment: .leading, spacing: 3) {
                        Text(f.title).font(.headline).lineLimit(2)
                        Text(left(f)).font(.subheadline).foregroundStyle(.white.opacity(0.85))
                        if let at = f.positionSeconds, let of = f.durationSeconds, at > 0, of > 0 { ProgressView(value: min(at / of, 1)).tint(.white).padding(.top, 4) }
                    }
                    .multilineTextAlignment(.leading).padding(14).padding(.top, 40).frame(maxWidth: .infinity, alignment: .leading)
                    .background(LinearGradient(colors: [.clear, .black.opacity(0.85)], startPoint: .top, endPoint: .bottom))
                }
                .overlay { if starting == f.id { ZStack { Color.black.opacity(0.5); ProgressView("Apro sulla TV").tint(.white) } } }
                .clipShape(.rect(cornerRadius: 22))
        }
        .buttonStyle(Press()).disabled(!remote.isOn)
    }

    private func row(_ h: Hit) -> some View {
        Button { play(h.id) } label: {
            HStack(spacing: 14) {
                RemoteImage(path: "/api/image/\(h.id)?type=Primary&w=160").frame(width: 52, height: 76).clipShape(.rect(cornerRadius: 9))
                VStack(alignment: .leading, spacing: 3) {
                    Text(h.name).font(.headline).multilineTextAlignment(.leading).lineLimit(2)
                    Text([h.year.map(String.init), ["Movie": "Film", "Series": "Serie", "Episode": "Episodio"][h.type]].compactMap(\.self).joined(separator: " · ")).font(.subheadline).foregroundStyle(.white.opacity(0.8))
                }
                Spacer(minLength: 0)
                if starting == h.id { ProgressView().tint(.white) } else { Image(systemName: "play.fill").accessibilityHidden(true) }
            }
            .contentShape(.rect)
        }
        .buttonStyle(Press()).disabled(!remote.isOn)
    }

    private func left(_ f: Resume) -> String {
        let f2 = { (s: Double) in Duration.seconds(s).formatted(.units(allowed: [.hours, .minutes], width: .narrow)) }
        if let at = f.positionSeconds, at > 0, let of = f.durationSeconds { return "Riprendi, mancano \(f2(max(60, of - at)))" }
        return [f.year.map(String.init), f.durationSeconds.map(f2)].compactMap(\.self).joined(separator: " · ")
    }
}

struct RoomScreen: View {
    @Environment(Remote.self) private var remote
    @AppStorage("volumeButtons") private var useButtons = true
    @AppStorage(RemoteActivity.setting) private var lockScreen = true
    private let looks = [("video", "Segue l’immagine"), ("music", "Segue la musica"), ("lounge", "Luce calda")]

    var body: some View {
        NavigationStack {
            Form {
                SoundbarSection()
                Section("Ambilight") {
                    Toggle("Luci accese", isOn: Binding(get: { remote.state?.ambilight?.on ?? false }, set: { remote.light(on: $0) }))
                    ForEach(looks, id: \.0) { id, name in
                        Button { remote.light(style: id) } label: {
                            HStack { Text(name); Spacer(); if remote.state?.ambilight?.on == true, remote.state?.ambilight?.style == id { Image(systemName: "checkmark").fontWeight(.semibold) } }
                        }
                    }
                }
                .disabled(remote.state?.ambilight == nil)
                Section {
                    if let at = remote.state?.sleepAt {
                        LabeledContent("Si spegne alle", value: Date(timeIntervalSince1970: at / 1000).formatted(date: .omitted, time: .shortened))
                        Button("Annulla il timer", role: .destructive) { remote.sleep(minutes: 0) }
                    } else {
                        ForEach([15, 30, 60, 90], id: \.self) { m in Button("Tra \(m) minuti") { remote.sleep(minutes: m) } }
                    }
                } header: { Text("Spegni la TV") }
                .disabled(!remote.isOn)
                Section {
                    Toggle("Comandi nella schermata di blocco", isOn: $lockScreen)
                } footer: { Text("Compaiono quando apri l’app con la TV accesa, e spariscono quando la spegni da qui.") }
                .onChange(of: lockScreen) { Task { await remote.refresh() } }
                Section {
                    Toggle("Tasti volume del telefono", isOn: $useButtons)
                } footer: { Text("Con l’app aperta, i tasti sul lato dell’iPhone alzano e abbassano la TV.") }
            }
            .foregroundStyle(.white)
            .scrollContentBackground(.hidden)
            .background(Pond(shade: 0.62))
            .navigationTitle("Audio e luci")
        }
    }
}

struct SoundbarSection: View {
    @Environment(Remote.self) private var remote
    @State private var signingIn = false
    @Environment(\.webAuthenticationSession) private var web

    var body: some View {
        Section {
            if let bar = remote.state?.soundbar, bar.signedIn {
                Toggle("Accesa", isOn: Binding(get: { bar.on ?? false }, set: { remote.soundbar(on: $0) }))
                if bar.on == true {
                    source("Audio della TV", "tv", chosen: bar.source == "TV")
                    source("Bluetooth", "bluetooth", chosen: bar.source == "BLUETOOTH")
                    if let on = bar.dialogue {
                        Toggle("Voci più chiare", isOn: Binding(get: { on }, set: { remote.soundbar(dialogue: $0) }))
                    }
                    ToneSlider(name: "Bassi", id: "bass", tone: bar.bass)
                    ToneSlider(name: "Alti", id: "treble", tone: bar.treble)
                    ToneSlider(name: "Voci", id: "center", tone: bar.center)
                }
            } else if remote.state?.soundbar?.signedIn == false {
                Button(signingIn ? "Un attimo…" : "Accedi a Bose") { signIn() }.disabled(signingIn)
            } else {
                Text("La soundbar non risponde.").foregroundStyle(.white.opacity(0.8))
            }
        } header: { Text("Soundbar") } footer: {
            if remote.state?.soundbar?.signedIn == false { Text("Una volta sola, con lo stesso account dell’app Bose. Va bene anche Google.") }
        }
    }

    private struct Login: Decodable, Sendable { let url: URL; let state: String }

    /// On Bose's own page. What comes back is a one-time code that only the mini PC can use.
    private func signIn() {
        signingIn = true
        Task {
            defer { signingIn = false }
            do {
                let login: Login = try await API.shared.get("/api/remote/soundbar/login")
                let back = try await web.authenticate(using: login.url, callback: .customScheme("bosemusic"), additionalHeaderFields: [:])
                let items = URLComponents(url: back, resolvingAgainstBaseURL: false)?.queryItems ?? []
                guard let code = items.first(where: { $0.name == "code" })?.value else {
                    return remote.say(items.first { $0.name == "error_description" }?.value ?? "Bose non ha completato l’accesso.")
                }
                try await API.shared.call("/api/remote/soundbar/login", ["state": login.state, "code": code], timeout: 40)
                await remote.refresh()
            } catch let e as ASWebAuthenticationSessionError where e.code == .canceledLogin {
            } catch { remote.say(error.localizedDescription) }
        }
    }

    private func source(_ name: String, _ id: String, chosen: Bool) -> some View {
        Button { remote.soundbar(source: id) } label: {
            HStack { Text(name); Spacer(); if chosen { Image(systemName: "checkmark").fontWeight(.semibold) } }
        }
    }
}

/// Zero is the soundbar's own balance; sent when the finger lifts.
private struct ToneSlider: View {
    @Environment(Remote.self) private var remote
    let name: String, id: String, tone: TVState.Soundbar.Tone?
    @State private var draft: Double?

    var body: some View {
        if let t = tone, t.max > t.min {
            HStack(spacing: 14) {
                Text(name).frame(width: 52, alignment: .leading)
                Slider(value: Binding(get: { draft ?? Double(t.current) }, set: { draft = $0 }),
                       in: Double(t.min)...Double(t.max), step: Double(t.step)) { editing in
                    if !editing, let to = draft { remote.soundbar(tone: id, Int(to)); draft = nil }
                }
                .accessibilityLabel(name)
                Text("\(Int(draft ?? Double(t.current)) / t.step)").monospacedDigit().frame(width: 30, alignment: .trailing)
            }
        }
    }
}
