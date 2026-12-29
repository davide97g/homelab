import ActivityKit
import AppIntents
import SwiftUI
import WidgetKit

private let pond = LinearGradient(colors: [Color(red: 0.24, green: 0.46, blue: 0.17), Color(red: 0.03, green: 0.31, blue: 0.37)], startPoint: .top, endPoint: .bottom)
private let lime = Color(red: 0.86, green: 0.98, blue: 0.45)

/// One round-cornered button, the same wherever it is shown.
private struct Key<I: AppIntent>: View {
    let intent: I, symbol: String, label: String
    var lit = false
    var height: CGFloat? = 46
    init(_ intent: I, _ symbol: String, _ label: String, lit: Bool = false, height: CGFloat? = 46) {
        self.intent = intent; self.symbol = symbol; self.label = label; self.lit = lit; self.height = height
    }
    var body: some View {
        Button(intent: intent) {
            Image(systemName: symbol).font(.title3.weight(.semibold)).foregroundStyle(lit ? .black : .white)
                .frame(maxWidth: .infinity, maxHeight: height ?? .infinity)
                .background(lit ? AnyShapeStyle(lime) : AnyShapeStyle(.white.opacity(0.2)), in: .rect(cornerRadius: 15))
        }
        .buttonStyle(.plain).accessibilityLabel(label)
    }
}

private struct Level: View {
    let value: Double
    var body: some View {
        Capsule().fill(.white.opacity(0.25)).frame(height: 6)
            .overlay(alignment: .leading) { GeometryReader { g in Capsule().fill(lime).frame(width: max(6, g.size.width * value)) } }
            .accessibilityHidden(true)
    }
}

// MARK: Lock Screen and Dynamic Island

struct RemoteLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: RemoteActivity.self) { context in
            VStack(spacing: 12) {
                heading(context.state)
                Level(value: context.state.level)
                keys(context.state)
            }
            .foregroundStyle(.white).padding(16)
            .activityBackgroundTint(Color(red: 0.04, green: 0.27, blue: 0.30).opacity(0.85))
            .activitySystemActionForegroundColor(.white)
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.center) { heading(context.state).padding(.horizontal, 4) }
                DynamicIslandExpandedRegion(.bottom) {
                    VStack(spacing: 10) { Level(value: context.state.level); keys(context.state) }.padding(.top, 4)
                }
            } compactLeading: {
                Image(systemName: "tv.fill").foregroundStyle(lime)
            } compactTrailing: {
                volume(context.state)
            } minimal: {
                Image(systemName: context.state.muted ? "speaker.slash.fill" : "tv.fill").foregroundStyle(lime)
            }
            .keylineTint(lime)
        }
    }

    private func heading(_ s: RemoteActivity.ContentState) -> some View {
        HStack(spacing: 8) {
            Image(systemName: "tv.fill").foregroundStyle(lime).accessibilityHidden(true)
            Text(s.title).font(.headline).lineLimit(1)
            Spacer(minLength: 8)
            volume(s).font(.headline)
        }
    }

    @ViewBuilder private func volume(_ s: RemoteActivity.ContentState) -> some View {
        if s.muted { Image(systemName: "speaker.slash.fill").accessibilityLabel("Muto") }
        else if let v = s.volume { Text("\(v)").monospacedDigit().contentTransition(.numericText(value: Double(v))).accessibilityLabel("Volume \(v)") }
    }

    private func keys(_ s: RemoteActivity.ContentState) -> some View {
        HStack(spacing: 8) {
            Key(VolumeDownIntent(), "minus", "Abbassa il volume")
            Key(VolumeUpIntent(), "plus", "Alza il volume")
            Key(MuteIntent(), "speaker.slash.fill", s.muted ? "Rimetti l’audio" : "Muto", lit: s.muted)
            Key(PlayPauseIntent(), "playpause.fill", "Pausa o riprendi")
            Key(PowerIntent(), "power", "Spegni la TV")
        }
    }
}

// MARK: Home Screen

struct RemoteWidget: Widget {
    struct Entry: TimelineEntry { let date: Date; let state: TVState? }

    // Read again after every button here, and otherwise when iOS feels like it: the level can
    // be behind if somebody used another remote.
    struct Provider: TimelineProvider {
        func placeholder(in: Context) -> Entry { Entry(date: .now, state: nil) }
        func getSnapshot(in: Context, completion: @escaping @Sendable (Entry) -> Void) { Task { completion(await now()) } }
        func getTimeline(in: Context, completion: @escaping @Sendable (Timeline<Entry>) -> Void) {
            Task { completion(Timeline(entries: [await now()], policy: .after(.now + 20 * 60))) }
        }
        private func now() async -> Entry { Entry(date: .now, state: try? await API.shared.get("/api/remote")) }
    }

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "it.davideghiotto.telecomando.widget", provider: Provider()) { entry in
            RemoteWidgetView(state: entry.state).foregroundStyle(.white).containerBackground(pond, for: .widget)
        }
        .configurationDisplayName("TV")
        .description("Volume, muto, pausa e accensione.")
        .supportedFamilies([.systemSmall, .systemMedium])
    }
}

private struct RemoteWidgetView: View {
    @Environment(\.widgetFamily) private var family
    let state: TVState?

    var body: some View {
        let muted = state?.volume?.muted == true
        let on = state?.on == true
        VStack(spacing: 8) {
            HStack {
                Text(state.map { RemoteActivity.ContentState($0).title } ?? "TV").font(.subheadline.weight(.semibold)).lineLimit(1)
                Spacer(minLength: 4)
                if on, let v = state?.volume?.current { Text("\(v)").font(.subheadline.weight(.semibold).monospacedDigit()).accessibilityLabel("Volume \(v)") }
            }
            if family == .systemSmall {
                HStack(spacing: 8) { down; up }
                HStack(spacing: 8) { mute(muted); power(on) }
            } else {
                Level(value: state.map { RemoteActivity.ContentState($0).level } ?? 0)
                HStack(spacing: 8) { down; up; mute(muted); Key(PlayPauseIntent(), "playpause.fill", "Pausa o riprendi", height: nil); power(on) }
            }
        }
    }
    private var down: some View { Key(VolumeDownIntent(), "minus", "Abbassa il volume", height: nil) }
    private var up: some View { Key(VolumeUpIntent(), "plus", "Alza il volume", height: nil) }
    private func mute(_ on: Bool) -> some View { Key(MuteIntent(), "speaker.slash.fill", on ? "Rimetti l’audio" : "Muto", lit: on, height: nil) }
    private func power(_ on: Bool) -> some View { Key(PowerIntent(), "power", on ? "Spegni la TV" : "Accendi la TV", lit: !on, height: nil) }
}
