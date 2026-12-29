import AVFAudio
import MediaPlayer
import SwiftUI

/// The phone's own volume buttons move the TV's volume while the app is in front.
///
/// iOS has no API for the buttons, only for the phone's volume: each press is noticed as a
/// change and undone, so the phone is left at the level it had.
@MainActor
final class VolumeButtons {
    private var watch: NSKeyValueObservation?
    private var level: Float = 0.5
    private var original: Float?
    fileprivate let view = MPVolumeView()

    func start(_ press: @escaping @MainActor (Int) -> Void) {
        guard watch == nil else { return }
        let audio = AVAudioSession.sharedInstance()
        try? audio.setCategory(.ambient, options: .mixWithOthers)
        try? audio.setActive(true)
        let now = audio.outputVolume
        original = now
        // at either end one of the two buttons would change nothing
        level = min(0.9, max(0.1, now))
        if level != now { set(level) }
        watch = audio.observe(\.outputVolume, options: .new) { [weak self] _, change in
            guard let new = change.newValue else { return }
            Task { @MainActor in
                guard let self, self.watch != nil, abs(new - self.level) > 0.01 else { return }
                press(new > self.level ? 1 : -1)
                self.set(self.level)
            }
        }
    }

    func stop() {
        guard watch != nil else { return }
        watch?.invalidate()
        watch = nil
        if let original, original != level { set(original) }
    }

    private func set(_ value: Float) {
        view.subviews.compactMap { $0 as? UISlider }.first?.value = value
    }

    /// While this view is in the window, iOS does not draw its own volume bar.
    struct Silencer: UIViewRepresentable {
        let buttons: VolumeButtons
        func makeUIView(context: Context) -> MPVolumeView { buttons.view }
        func updateUIView(_ view: MPVolumeView, context: Context) {}
    }
}
