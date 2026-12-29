import AudioToolbox
import AVFoundation
import SwiftUI

/// What the screen shows and does for one `WalkGuideView`. Pure, so it can be unit-tested without a phone.
enum WalkGuideStyle {
    static func symbol(forStatus status: String) -> String {
        switch status {
        case "arrived": return "checkmark.circle.fill"
        case "off_route": return "exclamationmark.triangle.fill"
        case "poor_signal": return "location.slash"
        default: return "figure.walk"
        }
    }

    /// The one headline line: the note for a status that needs one, else the next instruction, else a keep-going line.
    static func headline(_ view: WalkGuideView) -> String {
        if view.status == "arrived" { return "You have arrived." }
        if let note = view.note, view.status != "on_route" { return note }
        if let next = view.next { return next.text }
        return view.keepGoing ?? view.note ?? "Keep walking."
    }

    static func remaining(_ view: WalkGuideView) -> String {
        view.leftM >= 1000 ? String(format: "%.1f km left", view.leftM / 1000) : "\(Int(view.leftM.rounded())) m left"
    }
}

/// Speaks the engine's words and gives haptics. The engine decides what is said and when; this only delivers it.
@MainActor
final class WalkSpeaker: NSObject, AVSpeechSynthesizerDelegate {
    private let synth = AVSpeechSynthesizer()
    private let haptics = UINotificationFeedbackGenerator()

    private var ducking = false
    private var pending = 0
    private var sessionOn = false

    override init() {
        super.init()
        synth.delegate = self
    }

    /// The audio session is on while a crossing prompt asks for ducking or while something is being spoken, and off otherwise
    /// (which gives other apps' audio back at full volume). With the audio background mode, speech still plays with the screen off.
    private func refreshSession() {
        let want = ducking || pending > 0
        guard want != sessionOn else { return }
        sessionOn = want
        let session = AVAudioSession.sharedInstance()
        if want {
            try? session.setCategory(.playback, mode: .voicePrompt, options: [.duckOthers, .interruptSpokenAudioAndMixWithOthers])
            try? session.setActive(true)
        } else {
            try? session.setActive(false, options: .notifyOthersOnDeactivation)
        }
    }

    /// Lowers other audio (music, podcasts) while a crossing prompt is open, then gives it back. The engine says when (`duck`).
    /// Works even with speech off, so the music is lowered while a haptic prompt is open.
    func setDuck(_ on: Bool) {
        ducking = on
        refreshSession()
    }

    func deliver(_ view: WalkGuideView, speak: Bool) {
        ducking = view.duck
        if let prompt = view.prompt, prompt.haptic {
            if prompt.strength == "firm" { haptics.notificationOccurred(.warning) } else { UIImpactFeedbackGenerator(style: .light).impactOccurred() }
        }
        // A built-in system sound, so no sound file is bundled. It follows the silent switch.
        if view.prompt?.chime == true { AudioServicesPlaySystemSound(1013) }
        guard speak, let words = view.speech, !words.isEmpty else { refreshSession(); return }
        say(words)
    }

    /// Speaks one sentence. Driving guidance (v176) uses this too.
    func say(_ words: String) {
        pending += 1
        refreshSession()
        let utterance = AVSpeechUtterance(string: words)
        utterance.voice = AVSpeechSynthesisVoice(language: "en-AU")
        synth.speak(utterance)
    }

    func stop() {
        synth.stopSpeaking(at: .immediate)
        pending = 0
        ducking = false
        refreshSession()
    }

    nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        Task { @MainActor in
            self.pending = max(0, self.pending - 1)
            self.refreshSession()
        }
    }

    nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
        Task { @MainActor in
            self.pending = max(0, self.pending - 1)
            self.refreshSession()
        }
    }
}

/// Walking directions for one walking leg of a journey: the iPhone counterpart of the web WalkGuidancePanel
/// (docs/walking-guidance.md section 6). Needs `walkgraph.bin` in the app. Not compiled yet (no Mac here).
struct WalkGuideScreen: View {
    @EnvironmentObject private var model: PlannerModel
    @StateObject private var location = LocationFeed()
    @State private var walk: WalkGuidable.Walk
    let journeyIndex: Int

    init(walk: WalkGuidable.Walk, journeyIndex: Int) {
        _walk = State(initialValue: walk)
        self.journeyIndex = journeyIndex
    }

    @State private var started: WalkGuideStarted?
    @State private var view: WalkGuideView?
    @State private var error: String?
    @State private var speak = true
    @State private var preset = "standard"
    @State private var speaker = WalkSpeaker()
    @State private var testPct = 0.0
    @State private var testing = false
    @State private var testOffset = 0.0
    @State private var testAccuracy = 5.0
    @State private var testClock = 0.0
    @State private var nextWalk: WalkGuidable.Walk?

    var body: some View {
        List {
            guideCard.card().cardRow()
            if let view, view.offerReroute {
                Button { Task { await reroute() } } label: { Label("Find a way back", systemImage: "arrow.uturn.backward") }
                    .buttonStyle(PrimaryButtonStyle()).cardRow()
            }
            if let view, view.status == "arrived", let nextWalk {
                Button {
                    walk = nextWalk; self.nextWalk = nil
                    Task { await begin() }
                } label: { Label("Next walk: \(Int(nextWalk.distanceM.rounded())) m to \(nextWalk.to.name)", systemImage: "figure.walk") }
                    .buttonStyle(PrimaryButtonStyle()).cardRow()
            }
            SectionLabel(text: "Settings").cardRow(vertical: 2)
            VStack(alignment: .leading, spacing: 14) {
                Toggle("Speak directions", isOn: $speak).tint(Theme.brand).onChange(of: speak) { _, on in if !on { speaker.stop() } }
                Divider()
                Picker("Crossing prompts", selection: $preset) {
                    Text("Standard").tag("standard"); Text("Quiet (haptic only)").tag("quiet"); Text("Cautious").tag("cautious")
                }
                .pickerStyle(.menu)
                .onChange(of: preset) { _, _ in Task { await begin() } }
                // Changes are saved as they are made and apply to the next start of this screen or the next preset change.
                NavigationLink("Choose what is announced") { CrossingPrefsView().environmentObject(model) }
            }
            .card().cardRow()
            SectionLabel(text: "Test without walking").cardRow(vertical: 2)
            VStack(alignment: .leading, spacing: 14) {
                Toggle("Pretend I am on the walk", isOn: $testing).tint(Theme.brand)
                if testing {
                    Slider(value: $testPct, in: 0...1).tint(Theme.brand).onChange(of: testPct) { _, _ in Task { await pretend() } }
                    Stepper("Position error: \(Int(testAccuracy)) m (over 60 m is a weak position)", value: $testAccuracy, in: 1...200, step: 5)
                        .onChange(of: testAccuracy) { _, _ in Task { await pretend() } }
                    Stepper("Sideways: \(Int(testOffset)) m (left is plus)", value: $testOffset, in: -300...300, step: 10)
                        .onChange(of: testOffset) { _, _ in Task { await pretend() } }
                    Text("Moves a made-up position along the walk, so each cue can be tried at a desk.").font(.caption).foregroundStyle(.muted)
                }
            }
            .card().cardRow()
        }
        .scrollContentBackground(.hidden)
        .background(Theme.page)
        .listStyle(.insetGrouped)
        .navigationTitle("Walk")
        .navigationBarTitleDisplayMode(.inline)
        .task { await begin() }
        .onAppear { location.start(background: true); UIApplication.shared.isIdleTimerDisabled = true }
        .onDisappear {
            location.stop(); speaker.stop(); UIApplication.shared.isIdleTimerDisabled = false
            Task { await model.walkGuideStop() }
        }
        .onChange(of: location.fix) { _, fix in
            guard !testing, let fix else { return }
            Task { await step(WalkGuideFix(lat: fix.lat, lon: fix.lon, accuracyM: fix.accuracyM, tSec: ProcessInfo.processInfo.systemUptime)) }
        }
    }

    /// The one big card: what to do now, how far, and how much is left.
    @ViewBuilder private var guideCard: some View {
        if let view {
            HStack(alignment: .top, spacing: 14) {
                Image(systemName: WalkGuideStyle.symbol(forStatus: view.status))
                    .font(.title2)
                    .foregroundStyle(view.status == "off_route" ? Color.orange : view.status == "arrived" ? Color.green : Theme.brand)
                    .frame(width: 48, height: 48)
                    .background((view.status == "off_route" ? Color.orange : view.status == "arrived" ? Color.green : Theme.brand).opacity(0.14), in: Circle())
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 8) {
                    Text(WalkGuideStyle.headline(view)).font(.system(.title3, design: .rounded).weight(.semibold))
                    if let next = view.next, view.status == "on_route" { Text("In \(Int(next.distanceM.rounded())) m").font(.subheadline).foregroundStyle(.muted) }
                    ProgressView(value: min(max(view.fraction, 0), 1)).tint(Theme.brand)
                    Text(WalkGuideStyle.remaining(view)).font(.subheadline).foregroundStyle(.muted)
                    if let keep = view.keepGoing, view.status == "on_route" { Text(keep).font(.footnote).foregroundStyle(.muted) }
                }
                Spacer(minLength: 0)
            }
        } else if let error {
            Label(error, systemImage: "exclamationmark.triangle.fill").foregroundStyle(.red).frame(maxWidth: .infinity, alignment: .leading)
        } else if location.denied && !testing {
            Text("Location is off for this app. Turn it on in Settings, Privacy, Location Services, or use the test control below.").frame(maxWidth: .infinity, alignment: .leading)
        } else {
            HStack(spacing: 10) { ProgressView(); Text(started == nil ? "Finding the walk…" : "Waiting for your position…").foregroundStyle(.muted) }
                .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private func begin() async {
        do {
            started = try await model.walkGuideStart(WalkGuideStartRequest(from: Point(lat: walk.from.lat, lon: walk.from.lon), to: Point(lat: walk.to.lat, lon: walk.to.lon), preset: preset, speedMps: nil))
            view = nil; error = nil; testPct = 0; testOffset = 0; testAccuracy = 5
        } catch { self.error = error.localizedDescription }
    }

    private func step(_ fix: WalkGuideFix) async {
        do {
            let next = try await model.walkGuideStep(fix)
            view = next; error = nil
            speaker.deliver(next, speak: speak)
            await offerNext(next)
        } catch { self.error = error.localizedDescription }
    }

    /// A made-up position, placed by the engine (so the sideways maths exists once). The pretend clock moves on 10 s a step, so
    /// two steps 90 m off the walk are enough for "Find a way back".
    private func pretend() async {
        testClock += 10
        do {
            let next = try await model.walkGuideTestStep(WalkGuideTestRequest(fraction: testPct, offsetM: testOffset, accuracyM: testAccuracy, tSec: testClock))
            view = next; error = nil
            speaker.deliver(next, speak: speak)
            await offerNext(next)
        } catch { self.error = error.localizedDescription }
    }

    /// When the walk is done, offer the next walking leg (offered, never started by itself).
    private func offerNext(_ v: WalkGuideView) async {
        guard v.status == "arrived", nextWalk == nil else { return }
        nextWalk = await model.walkGuideNext(index: journeyIndex, afterLegIndex: walk.legIndex)
    }

    private func reroute() async {
        guard let fix = location.fix else { return }
        do {
            let r = try await model.walkGuideReroute(lat: fix.lat, lon: fix.lon)
            if r.rerouted, let path = r.path, let total = r.totalM, let steps = r.steps { started = WalkGuideStarted(path: path, totalM: total, steps: steps); view = nil }
            else { error = r.reason ?? "No way back found from here." }
        } catch { self.error = error.localizedDescription }
    }
}
