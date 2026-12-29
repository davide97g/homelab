import SwiftUI

struct RemoteScreen: View {
    @Environment(Remote.self) private var remote
    @AppStorage("arrows") private var arrows = false
    @State private var typing = false
    @State private var confirmOff = false

    var body: some View {
        VStack(spacing: 14) {
            header
            Group { if arrows { ArrowPad() } else { TouchPad() } }
                .frame(maxHeight: .infinity)
                .overlay(alignment: .topTrailing) {
                    Button { arrows.toggle() } label: {
                        Image(systemName: arrows ? "hand.draw" : "dpad").font(.body.weight(.medium)).frame(width: 44, height: 44)
                    }
                    .accessibilityLabel(arrows ? "Usa la superficie" : "Usa le frecce")
                    .padding(8)
                }
            GlassEffectContainer(spacing: 10) {
                VStack(spacing: 10) {
                    HStack(spacing: 10) {
                        PadButton("Indietro", "chevron.backward") { remote.key("Back") }
                        PadButton("Home", "house.fill") { remote.key("Home") }
                        PadButton("Opzioni", "ellipsis") { remote.key("Options") }
                        PadButton("Tastiera", "keyboard") { typing = true }
                    }
                    PlaybackRow()
                    VolumeRow()
                }
            }
        }
        .foregroundStyle(.white)
        .padding(.horizontal, 16).padding(.bottom, 12)
        .background(Pond())
        .disabled(!remote.reachable)
        .sheet(isPresented: $typing) { TypeSheet() }
        .confirmationDialog("Spegnere la TV?", isPresented: $confirmOff, titleVisibility: .visible) {
            Button("Spegni", role: .destructive) { remote.power() }
        }
    }

    private var header: some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.title2.weight(.semibold)).lineLimit(1)
                Text(subtitle).font(.subheadline).foregroundStyle(.white.opacity(0.85)).lineLimit(1)
            }
            .shadow(color: .black.opacity(0.35), radius: 6)
            Spacer(minLength: 0)
            Button { if remote.isOn { confirmOff = true } else { remote.power() } } label: {
                Image(systemName: "power").font(.title3.weight(.semibold)).frame(width: 52, height: 52)
                    .foregroundStyle(remote.isOn ? .white : .black)
            }
            .glassEffect(remote.isOn ? .regular.interactive() : .regular.tint(Color(red: 0.86, green: 0.98, blue: 0.45)).interactive(), in: .circle)
            .accessibilityLabel(remote.isOn ? "Spegni la TV" : "Accendi la TV")
        }
        .padding(.top, 4)
    }

    private var title: String {
        guard remote.reachable else { return "Non collegato" }
        guard let s = remote.state else { return "TV" }
        return s.on ? s.nowPlaying?.name ?? s.app?.name ?? "TV" : "TV spenta"
    }
    private var subtitle: String {
        guard remote.reachable else { return "Sei sul Wi-Fi di casa?" }
        guard let s = remote.state else { return "Un attimo…" }
        guard s.on else { return "Tocca per accenderla" }
        if let at = s.sleepAt { return "Si spegne alle \(Date(timeIntervalSince1970: at / 1000).formatted(date: .omitted, time: .shortened))" }
        return s.nowPlaying.map { $0.paused ? "In pausa" : "In riproduzione" } ?? "Accesa"
    }
}

/// The surface: slide to move, tap for OK, slide and hold to keep going. The finger leaves
/// rings on the water.
struct TouchPad: View {
    @Environment(Remote.self) private var remote
    @Environment(\.accessibilityReduceMotion) private var still
    private struct Ring: Identifiable { let id = UUID(); let at: CGPoint; let born = Date(); let strong: Bool }
    @State private var rings: [Ring] = []
    @State private var anchor: CGPoint?
    @State private var began = Date()
    @State private var moved = false
    @State private var steps = 0
    @State private var oks = 0
    @State private var holding: Task<Void, Never>?
    private let stride: CGFloat = 48

    var body: some View {
        TimelineView(.animation(paused: rings.isEmpty || still)) { time in
            Canvas { g, _ in
                for r in rings {
                    let life: Double = r.strong ? 0.9 : 0.6
                    let t = time.date.timeIntervalSince(r.born) / life
                    guard t >= 0, t < 1 else { continue }
                    let out = 1 - pow(1 - t, 3)
                    for (k, lag) in [0.0, 0.35].enumerated() {
                        let radius = max(0, out - lag) * (r.strong ? 150 : 60)
                        guard radius > 0 else { continue }
                        let box = CGRect(x: r.at.x - radius, y: r.at.y - radius * 0.8, width: radius * 2, height: radius * 1.6)
                        g.stroke(Path(ellipseIn: box), with: .color(.white.opacity((1 - t) * (k == 0 ? 0.75 : 0.4))), lineWidth: r.strong ? 3 : 2)
                    }
                }
            }
        }
        .background { Color(red: 0.0, green: 0.16, blue: 0.2).opacity(0.28) }
        .overlay {
            if rings.isEmpty {
                Text("Scorri per muoverti, tocca per OK").font(.subheadline.weight(.medium)).foregroundStyle(.white.opacity(0.9))
                    .shadow(color: .black.opacity(0.4), radius: 5).transition(.opacity).allowsHitTesting(false)
            }
        }
        .clipShape(.rect(cornerRadius: 36))
        .overlay { RoundedRectangle(cornerRadius: 36).strokeBorder(.white.opacity(0.35), lineWidth: 1) }
        .contentShape(.rect(cornerRadius: 36))
        .gesture(drag)
        .sensoryFeedback(.selection, trigger: steps)
        .sensoryFeedback(.impact(weight: .medium), trigger: oks)
        .accessibilityElement()
        .accessibilityLabel("Superficie")
        .accessibilityHint("Tocca due volte per OK. Azioni per le frecce.")
        .accessibilityAction { remote.key("Confirm") }
        .accessibilityAction(named: "Su") { remote.key("CursorUp") }
        .accessibilityAction(named: "Giù") { remote.key("CursorDown") }
        .accessibilityAction(named: "Sinistra") { remote.key("CursorLeft") }
        .accessibilityAction(named: "Destra") { remote.key("CursorRight") }
    }

    private var drag: some Gesture {
        DragGesture(minimumDistance: 0)
            .onChanged { v in
                guard let from = anchor else { anchor = v.location; began = .now; moved = false; return }
                let dx = v.location.x - from.x, dy = v.location.y - from.y
                guard max(abs(dx), abs(dy)) >= (moved ? stride : stride * 0.6) else { return }
                let name = abs(dx) > abs(dy) ? (dx > 0 ? "CursorRight" : "CursorLeft") : (dy > 0 ? "CursorDown" : "CursorUp")
                moved = true
                anchor = v.location
                steps += 1
                ripple(v.location, strong: false)
                remote.key(name)
                hold(name)
            }
            .onEnded { v in
                holding?.cancel()
                if !moved, Date.now.timeIntervalSince(began) < 0.6 { oks += 1; ripple(v.location, strong: true); remote.key("Confirm") }
                anchor = nil
            }
    }

    private func hold(_ name: String) {
        holding?.cancel()
        holding = Task {
            try? await Task.sleep(for: .milliseconds(450))
            while !Task.isCancelled {
                remote.key(name, repeating: true); steps += 1
                try? await Task.sleep(for: .milliseconds(130))
            }
        }
    }

    private func ripple(_ at: CGPoint, strong: Bool) {
        rings.removeAll { Date.now.timeIntervalSince($0.born) > 1 }
        let ring = Ring(at: at, strong: strong)
        rings.append(ring)
        Task { try? await Task.sleep(for: .seconds(1.6)); withAnimation { rings.removeAll { $0.id == ring.id } } }
    }
}

struct ArrowPad: View {
    @Environment(Remote.self) private var remote
    var body: some View {
        GeometryReader { g in
            let side = min(g.size.width, g.size.height, 330)
            ZStack {
                Circle().fill(.clear).glassEffect(.regular, in: .circle)
                arrow("Su", "chevron.up", "CursorUp").offset(y: -side * 0.35)
                arrow("Giù", "chevron.down", "CursorDown").offset(y: side * 0.35)
                arrow("Sinistra", "chevron.left", "CursorLeft").offset(x: -side * 0.35)
                arrow("Destra", "chevron.right", "CursorRight").offset(x: side * 0.35)
                Button { remote.key("Confirm") } label: { Text("OK").font(.title2.weight(.semibold)).frame(width: side * 0.36, height: side * 0.36).contentShape(.circle) }
                    .buttonStyle(Press()).background(.white.opacity(0.22), in: .circle)
            }
            .frame(width: side, height: side)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }
    private func arrow(_ label: String, _ symbol: String, _ key: String) -> some View {
        Button { remote.key(key, repeating: true) } label: {
            Image(systemName: symbol).font(.title.weight(.semibold)).frame(width: 84, height: 84).contentShape(.circle)
        }
        .buttonStyle(Press()).buttonRepeatBehavior(.enabled).accessibilityLabel(label)
    }
}

/// Answers the finger at once: smaller, and a tap in the hand.
struct Press: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .scaleEffect(configuration.isPressed ? 0.94 : 1)
            .opacity(configuration.isPressed ? 0.7 : 1)
            .animation(.snappy(duration: 0.15), value: configuration.isPressed)
            .sensoryFeedback(.impact(weight: .light), trigger: configuration.isPressed) { _, now in now }
    }
}

struct PadButton: View {
    let label: String, symbol: String, action: () -> Void
    init(_ label: String, _ symbol: String, action: @escaping () -> Void) { self.label = label; self.symbol = symbol; self.action = action }
    var body: some View {
        Button(action: action) {
            Image(systemName: symbol).font(.title3.weight(.semibold)).frame(maxWidth: .infinity, minHeight: 54).contentShape(.capsule)
        }
        .buttonStyle(Press()).glassEffect(.regular.interactive(), in: .capsule).accessibilityLabel(label)
    }
}

struct PlaybackRow: View {
    @Environment(Remote.self) private var remote
    @State private var scrub: Double?

    var body: some View {
        let playing = remote.state?.nowPlaying
        VStack(spacing: 6) {
            HStack(spacing: 10) {
                PadButton("Indietro di 30 secondi", "gobackward.30") { playing == nil ? remote.key("Rewind") : remote.skip(-30) }
                PadButton("Pausa o riprendi", playing.map { $0.paused ? "play.fill" : "pause.fill" } ?? "playpause.fill") { remote.playPause() }
                PadButton("Avanti di 30 secondi", "goforward.30") { playing == nil ? remote.key("FastForward") : remote.skip(30) }
            }
            if let p = playing, let length = p.duration, length > 0 {
                let now = scrub ?? min(p.position ?? 0, length)
                HStack(spacing: 10) {
                    Text(clock(now))
                    Slider(value: Binding(get: { now }, set: { scrub = $0 }), in: 0...length) { editing in
                        if !editing, let to = scrub { remote.seek(to: to); scrub = nil }
                    }
                    .tint(.white).accessibilityLabel("Punto del film").accessibilityValue(clock(now))
                    Text("-" + clock(length - now))
                }
                .font(.footnote.weight(.medium).monospacedDigit())
                .padding(.horizontal, 16).frame(minHeight: 48).glassEffect(.regular, in: .capsule)
            }
        }
    }
    private func clock(_ s: Double) -> String { Duration.seconds(s).formatted(.time(pattern: s >= 3600 ? .hourMinuteSecond : .minuteSecond)) }
}

struct VolumeRow: View {
    @Environment(Remote.self) private var remote
    var body: some View {
        let v = remote.state?.volume
        let level = remote.volumeDraft ?? Double(v?.current ?? v?.min ?? 0)
        HStack(spacing: 12) {
            Button { remote.toggleMute() } label: {
                Image(systemName: v?.muted == true ? "speaker.slash.fill" : "speaker.wave.2.fill").font(.title3.weight(.semibold)).frame(width: 48, height: 54).contentShape(.rect)
            }
            .buttonStyle(Press()).accessibilityLabel(v?.muted == true ? "Rimetti l’audio" : "Muto")
            Slider(value: Binding(get: { level }, set: { if $0.rounded() != level { remote.setVolume($0.rounded()) } }), in: Double(v?.min ?? 0)...Double(v?.max ?? 60))
                .tint(.white).accessibilityLabel("Volume della TV").accessibilityValue("\(Int(level))")
            Text("\(Int(level))").font(.title3.weight(.semibold).monospacedDigit()).frame(width: 34, alignment: .trailing)
        }
        .padding(.leading, 6).padding(.trailing, 18)
        .glassEffect(.regular, in: .capsule)
        .disabled(v == nil)
    }
}

/// Text for the page the mini PC shows. The TV's own apps do not take text from outside.
struct TypeSheet: View {
    @Environment(Remote.self) private var remote
    @Environment(\.dismiss) private var dismiss
    @State private var text = ""
    @FocusState private var focused: Bool

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("Scrivi qui", text: $text).focused($focused).autocorrectionDisabled().textInputAutocapitalization(.never)
                        .submitLabel(.send).onSubmit(send)
                    Button("Cancella una lettera sulla TV") { remote.ask("/api/hdmi/key", ["key": "Delete"]) }
                } footer: {
                    Text("Scrive nella pagina aperta su Mini PC, nel campo selezionato. Netflix, YouTube e le altre app della TV non accettano testo da qui.")
                }
            }
            .navigationTitle("Tastiera").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Chiudi") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("Scrivi", action: send).disabled(text.isEmpty) }
            }
        }
        .presentationDetents([.medium])
        .onAppear { focused = true }
    }
    private func send() {
        guard !text.isEmpty else { return }
        remote.ask("/api/hdmi/text", ["text": text]); text = ""
    }
}
