import ActivityKit
import AppIntents
import SwiftUI
import WidgetKit

@main
struct ControlsBundle: WidgetBundle {
    var body: some Widget {
        RemoteLiveActivity()
        RemoteWidget()
        VolumeUpControl()
        VolumeDownControl()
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

struct VolumeUpControl: ControlWidget {
    var body: some ControlWidgetConfiguration {
        StaticControlConfiguration(kind: "it.davideghiotto.telecomando.up") {
            ControlWidgetButton(action: VolumeUpIntent()) { Label("Alza TV", systemImage: "speaker.plus.fill") }
        }.displayName("Alza il volume")
    }
}

struct VolumeDownControl: ControlWidget {
    var body: some ControlWidgetConfiguration {
        StaticControlConfiguration(kind: "it.davideghiotto.telecomando.down") {
            ControlWidgetButton(action: VolumeDownIntent()) { Label("Abbassa TV", systemImage: "speaker.minus.fill") }
        }.displayName("Abbassa il volume")
    }
}
