// The on-device listener for voice calls in speech mode: the microphone through macOS's voice
// processing (echo cancellation, so the Mac's own voice is not heard back), into on-device speech
// recognition. Chromium's speech recognition has no service inside Electron, so this stands in.
//
// It writes one JSON line per event on stdout (shared/voice.ts HeardEvent): partial guesses, a
// final utterance after a short silence, how loud the microphone is (about 20 a second, while
// listening; the composer's glow follows it), its state, and errors. It reads commands from stdin, one
// per line: pause, resume, stop. `--check` prints whether it may listen, without asking.
//
// Built by scripts/build-electron.ts into dist-electron/voice/listen (macOS only).
import AVFoundation
import Foundation
import Speech

setvbuf(stdout, nil, _IOLBF, 0)

func emit(_ obj: [String: Any]) {
  guard let data = try? JSONSerialization.data(withJSONObject: obj), let line = String(data: data, encoding: .utf8) else { return }
  print(line)
  fflush(stdout)
}

func option(_ name: String) -> String? {
  let args = CommandLine.arguments
  guard let i = args.firstIndex(of: name), i + 1 < args.count else { return nil }
  return args[i + 1]
}

func speechStatus() -> String {
  switch SFSpeechRecognizer.authorizationStatus() {
  case .authorized: return "granted"
  case .denied: return "denied"
  case .restricted: return "restricted"
  case .notDetermined: return "not-asked"
  @unknown default: return "unknown"
  }
}

let locale = Locale(identifier: option("--lang") ?? Locale.current.identifier)

if CommandLine.arguments.contains("--check") {
  let r = SFSpeechRecognizer(locale: locale)
  emit(["type": "check", "speech": speechStatus(), "available": r?.isAvailable ?? false, "onDevice": r?.supportsOnDeviceRecognition ?? false])
  exit(0)
}

/** After this long with no new words, what was heard is a finished utterance. */
let SILENCE_SECONDS = 1.1
let LEVEL_EVERY_SECONDS = 0.05

final class Listener {
  let engine = AVAudioEngine()
  let recognizer: SFSpeechRecognizer
  var request: SFSpeechAudioBufferRecognitionRequest?
  var task: SFSpeechRecognitionTask?
  var paused = false
  var heard = ""
  var silence: DispatchWorkItem?
  /** Bumped for each utterance, so a late callback of an old task is ignored. */
  var round = 0

  init?(locale: Locale) {
    guard let r = SFSpeechRecognizer(locale: locale) else { return nil }
    recognizer = r
  }

  func start() throws {
    let input = engine.inputNode
    // No voice processing (the system's echo cancellation): with it on, this tap got nothing but
    // silence, so no word was ever heard. The agent's voice is kept out another way: the listener
    // is paused while it speaks (voice/speech.ts, voice/heardLine.ts).
    let format = input.outputFormat(forBus: 0)
    input.installTap(onBus: 0, bufferSize: 1024, format: format) { [weak self] buffer, _ in
      self?.request?.append(buffer)
      self?.meter(buffer)
    }
    engine.prepare()
    try engine.start()
    begin()
  }

  /** The buffer's loudness, 0 to 1 (-50 dB is silence, -10 dB loud speech), at most every 50 ms. */
  var meteredAt = 0.0
  func meter(_ buffer: AVAudioPCMBuffer) {
    guard let samples = buffer.floatChannelData?[0], buffer.frameLength > 0 else { return }
    let now = ProcessInfo.processInfo.systemUptime
    if now - meteredAt < LEVEL_EVERY_SECONDS { return }
    meteredAt = now
    var sum: Float = 0
    for i in 0..<Int(buffer.frameLength) { sum += samples[i] * samples[i] }
    let rms = sqrt(sum / Float(buffer.frameLength))
    let db = 20 * log10(max(rms, 1e-7))
    let level = max(0, min(1, (db + 50) / 40))
    DispatchQueue.main.async { [weak self] in
      guard let self, !self.paused else { return }
      emit(["type": "level", "level": (Double(level) * 1000).rounded() / 1000])
    }
  }

  func begin() {
    guard !paused else { return }
    round += 1
    let mine = round
    heard = ""
    let req = SFSpeechAudioBufferRecognitionRequest()
    req.shouldReportPartialResults = true
    if recognizer.supportsOnDeviceRecognition { req.requiresOnDeviceRecognition = true }
    if #available(macOS 13, *) { req.addsPunctuation = true }
    request = req
    task = recognizer.recognitionTask(with: req) { [weak self] result, error in
      DispatchQueue.main.async {
        guard let self, mine == self.round else { return }
        if let result {
          let text = result.bestTranscription.formattedString
          if result.isFinal { self.finish(text); return }
          if text != self.heard {
            self.heard = text
            emit(["type": "partial", "text": text])
            self.waitForSilence()
          }
        } else if error != nil {
          // The recognizer gave up on this one (no speech for a while): start a fresh one.
          self.finish(self.heard)
        }
      }
    }
    emit(["type": "state", "state": "listening"])
  }

  func waitForSilence() {
    silence?.cancel()
    let item = DispatchWorkItem { [weak self] in self?.request?.endAudio() }
    silence = item
    DispatchQueue.main.asyncAfter(deadline: .now() + SILENCE_SECONDS, execute: item)
  }

  func finish(_ text: String) {
    silence?.cancel()
    let said = text.trimmingCharacters(in: .whitespacesAndNewlines)
    if !said.isEmpty { emit(["type": "final", "text": said]) }
    task?.cancel()
    task = nil
    request = nil
    begin()
  }

  func pause() {
    guard !paused else { return }
    paused = true
    round += 1
    silence?.cancel()
    task?.cancel()
    task = nil
    request = nil
    emit(["type": "state", "state": "paused"])
  }

  func resume() {
    guard paused else { return }
    paused = false
    begin()
  }
}

func fail(_ code: String, _ reason: String) -> Never {
  emit(["type": "error", "code": code, "reason": reason])
  exit(1)
}

SFSpeechRecognizer.requestAuthorization { status in
  DispatchQueue.main.async {
    guard status == .authorized else {
      fail("denied", "Speech recognition is off for Agent canvas. Turn it on in System Settings → Privacy & Security → Speech Recognition.")
    }
    AVCaptureDevice.requestAccess(for: .audio) { granted in
      DispatchQueue.main.async {
        guard granted else { fail("denied", "The microphone is off for Agent canvas. Turn it on in System Settings → Privacy & Security → Microphone.") }
        guard let listener = Listener(locale: locale), listener.recognizer.isAvailable else {
          fail("unavailable", "Speech recognition is not available for \(locale.identifier) on this Mac.")
        }
        do { try listener.start() } catch { fail("failed", "The microphone could not start: \(error.localizedDescription)") }
        Thread.detachNewThread {
          while let line = readLine() {
            let cmd = line.trimmingCharacters(in: .whitespaces)
            DispatchQueue.main.async {
              switch cmd {
              case "pause": listener.pause()
              case "resume": listener.resume()
              case "stop": emit(["type": "state", "state": "stopped"]); exit(0)
              default: break
              }
            }
          }
          // The app went away: stop listening.
          exit(0)
        }
        // Kept alive by the run loop below.
        _ = Unmanaged.passRetained(listener)
      }
    }
  }
}

RunLoop.main.run()
