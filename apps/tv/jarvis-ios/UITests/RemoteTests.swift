import XCTest

@MainActor
final class RemoteTests: XCTestCase {
    private func start(_ more: String...) -> XCUIApplication {
        continueAfterFailure = true
        let app = XCUIApplication()
        app.launchArguments = ["-host", "http://127.0.0.1:8798", "-volumeButtons", "NO"] + more
        app.launch()
        return app
    }
    private func log() async throws -> [String] {
        try await Task.sleep(for: .milliseconds(700))
        let (data, _) = try await URLSession.shared.data(from: URL(string: "http://127.0.0.1:8798/log")!)
        return try JSONDecoder().decode([String].self, from: data)
    }

    func testSurfaceAndButtons() async throws {
        let app = start("-arrows", "NO")
        XCTAssert(app.staticTexts["Un film di prova"].waitForExistence(timeout: 10))
        _ = try await log()
        let pad = app.descendants(matching: .any)["Superficie"].firstMatch
        let middle = pad.coordinate(withNormalizedOffset: .init(dx: 0.5, dy: 0.5))
        middle.tap()
        var sent = try await log()
        XCTAssertEqual(sent, [#"/api/key {"key":"Confirm"}"#])
        for (dx, dy, key) in [(40.0, 0.0, "CursorRight"), (-40, 0, "CursorLeft"), (0, 40, "CursorDown"), (0, -40, "CursorUp")] {
            middle.press(forDuration: 0.02, thenDragTo: middle.withOffset(.init(dx: dx, dy: dy)))
            sent = try await log()
            XCTAssertEqual(Set(sent), [#"/api/key {"key":"\#(key)"}"#], "\(sent)")
        }
        for (label, want) in [("Indietro", "Back"), ("Home", "Home"), ("Opzioni", "Options"), ("Pausa o riprendi", "PlayPause")] {
            app.buttons[label].firstMatch.tap()
            sent = try await log()
            XCTAssertEqual(sent, [#"/api/key {"key":"\#(want)"}"#])
        }
        app.buttons["Avanti di 30 secondi"].tap()
        sent = try await log(); XCTAssertEqual(sent, [#"/api/seek {"delta":30}"#])
        app.buttons["Muto"].tap()
        sent = try await log(); XCTAssertEqual(sent, [#"/api/remote/volume {"muted":true}"#])
        app.sliders["Volume della TV"].adjust(toNormalizedSliderPosition: 0.5)
        sent = try await log(); XCTAssert(sent.last?.contains("current") == true, "\(sent)")
        app.buttons["Spegni la TV"].tap()
        app.buttons["Spegni"].firstMatch.tap()
        sent = try await log(); XCTAssertEqual(sent, [#"/api/remote/power {"on":false}"#])
    }

    func testOtherTabs() async throws {
        let app = start("-tab", "1")
        XCTAssert(app.buttons["Netflix"].waitForExistence(timeout: 10))
        _ = try await log()
        app.buttons["Mini PC"].tap()
        var sent = try await log(); XCTAssertEqual(sent, [#"/api/remote/open {"miniPc":true}"#])
        app.buttons["Netflix"].tap()
        sent = try await log(); XCTAssertEqual(sent, [#"/api/remote/open {"package":"com.netflix.ninja"}"#])
        app.tabBars.buttons["Film"].tap()
        app.buttons.containing(.staticText, identifier: "Un film di prova").firstMatch.tap()
        sent = try await log(); XCTAssertEqual(sent, [#"/api/play {"itemId":"f1"}"#])
        app.tabBars.buttons["Audio e luci"].tap()
        app.switches["Voci più chiare"].switches.firstMatch.tap()
        sent = try await log(); XCTAssertEqual(sent, [#"/api/remote/soundbar {"dialogue":true}"#])
        app.buttons["Bluetooth"].tap()
        sent = try await log(); XCTAssertEqual(sent, [#"/api/remote/soundbar {"source":"bluetooth"}"#])
        app.swipeUp()
        app.buttons["Segue la musica"].tap()
        sent = try await log(); XCTAssert(sent.first?.contains("music") == true, "\(sent)")
        app.buttons["Tra 30 minuti"].tap()
        sent = try await log(); XCTAssertEqual(sent, [#"/api/remote/sleep {"minutes":30}"#])
    }
}
