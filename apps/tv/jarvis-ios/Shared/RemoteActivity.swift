import ActivityKit
import Foundation
import WidgetKit

/// The controls on the Lock Screen, and in the Dynamic Island on the iPhones that have one.
struct RemoteActivity: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        var title: String
        var on: Bool
        var volume: Int?
        /// 0...1 along the soundbar's own range
        var level: Double
        var muted: Bool

        init(_ s: TVState) {
            title = s.on ? s.nowPlaying?.name ?? s.app?.name ?? "TV" : "TV spenta"
            on = s.on
            volume = s.volume?.current
            level = s.volume.map { $0.max > $0.min ? Double($0.current - $0.min) / Double($0.max - $0.min) : 0 } ?? 0
            muted = s.volume?.muted ?? false
        }
    }

    static let setting = "lockScreen"
    private static var wanted: Bool { UserDefaults.standard.object(forKey: setting) as? Bool ?? true }

    /// Brings what is shown in line with the TV. iOS lets a new one start only from the app in
    /// front (`start`) or a button; it ends by itself when the TV is off, or after eight hours.
    static func sync(_ state: TVState, start: Bool) async {
        let running = Activity<RemoteActivity>.activities
        guard state.on, wanted else { return await stop() }
        let content = ActivityContent(state: ContentState(state), staleDate: .now + 4 * 3600)
        if running.isEmpty {
            guard start, ActivityAuthorizationInfo().areActivitiesEnabled else { return }
            _ = try? Activity.request(attributes: RemoteActivity(), content: content)
        }
        for activity in running where activity.content.state != content.state { await activity.update(content) }
    }

    static func stop() async {
        for activity in Activity<RemoteActivity>.activities { await activity.end(nil, dismissalPolicy: .immediate) }
    }
}
