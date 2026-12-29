import AppIntents
import SwiftUI
import WidgetKit

@main
struct ControlsBundle: WidgetBundle {
    var body: some Widget {
        RemoteWidget()
        PlayPauseControl()
        MuteControl()
        PowerControl()
        SoundbarControl()
    }
}

struct PlayPauseControl: ControlWidget {
    var body: some ControlWidgetConfiguration {
        StaticControlConfiguration(kind: "it.davideghiotto.telecomando.play") {
            ControlWidgetButton(action: PlayPauseIntent()) { Label("Pausa TV", systemImage: "playpause.fill") }
        }.displayName("Pausa o riprendi")
    }
}

struct MuteControl: ControlWidget {
    var body: some ControlWidgetConfiguration {
        StaticControlConfiguration(kind: "it.davideghiotto.telecomando.mute") {
            ControlWidgetButton(action: MuteIntent()) { Label("Muto TV", systemImage: "speaker.slash.fill") }
        }.displayName("Muto")
    }
}

struct PowerControl: ControlWidget {
    var body: some ControlWidgetConfiguration {
        StaticControlConfiguration(kind: "it.davideghiotto.telecomando.power") {
            ControlWidgetButton(action: PowerIntent()) { Label("Accendi o spegni TV", systemImage: "power") }
        }.displayName("Accendi o spegni")
    }
}

struct SoundbarControl: ControlWidget {
    var body: some ControlWidgetConfiguration {
        StaticControlConfiguration(kind: "it.davideghiotto.telecomando.soundbar") {
            ControlWidgetButton(action: SoundbarPowerIntent()) { Label("Soundbar", systemImage: "hifispeaker.fill") }
        }.displayName("Accendi o spegni la soundbar")
    }
}

// The widget only sends: a state shown here would be minutes old.
struct RemoteWidget: Widget {
    struct Entry: TimelineEntry { let date = Date() }
    struct Provider: TimelineProvider {
        func placeholder(in: Context) -> Entry { Entry() }
        func getSnapshot(in: Context, completion: @escaping (Entry) -> Void) { completion(Entry()) }
        func getTimeline(in: Context, completion: @escaping (Timeline<Entry>) -> Void) {
            completion(Timeline(entries: [Entry()], policy: .never))
        }
    }

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "it.davideghiotto.telecomando.widget", provider: Provider()) { _ in
            HStack(spacing: 10) {
                button(VolumeDownIntent(), "speaker.minus.fill", "Abbassa il volume")
                button(VolumeUpIntent(), "speaker.plus.fill", "Alza il volume")
                button(PlayPauseIntent(), "playpause.fill", "Pausa o riprendi")
                button(PowerIntent(), "power", "Accendi o spegni")
            }
            .containerBackground(for: .widget) {
                LinearGradient(colors: [Color(red: 0.36, green: 0.66, blue: 0.22), Color(red: 0.05, green: 0.44, blue: 0.50)],
                               startPoint: .top, endPoint: .bottom)
            }
        }
        .configurationDisplayName("TV")
        .description("Volume, pausa e accensione.")
        .supportedFamilies([.systemMedium])
    }

    private func button(_ intent: some AppIntent, _ symbol: String, _ label: String) -> some View {
        Button(intent: intent) {
            Image(systemName: symbol).font(.title2.weight(.semibold)).foregroundStyle(.white)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(.white.opacity(0.2), in: .rect(cornerRadius: 18))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }
}
