# Hands-free conversation

With hands-free conversation on (the default), a two-finger hold on the glasses opens the Guide,
and from then on the conversation runs by voice:

- **Talk to send.** The wearer just speaks, and a pause sends the turn.
- **Interrupt.** The wearer can interrupt the Guide at any time by speaking.
- **Answer by voice.** Confirmation cards are answered by voice as well.

Gestures still work in hands-free mode, but none is required after the first hold.

The setting is **Settings → Voice and conversation → Hands-free conversation** on the phone. With it off, the Guide
uses two-finger taps and swipes as before. It applies only with glasses: phone-only use is
unchanged.

## What the wearer hears and sees

Every state change is audible, so the flow can be followed without looking at the HUD.

| Moment | Sound or speech | HUD |
|---|---|---|
| Setup screen | "Hold with two fingers to open Guide, then just speak. Pause to send." | |
| Held turn starts | Start cue | Listening card |
| Turn starts by voice | No cue (the wearer is already talking) | Listening card |
| Turn sent after a pause | End cue | Thinking |
| Guide finished, listening again | One soft rising note (`LISTENING`), 0.5 s after all speech ends | A live audio waveform replaces the gesture hints |
| Conversation open, nothing said yet | Two soft pulses (`WAITING`) every 3 s, never over the wearer's own turn. They stop when the conversation closes | |
| Confirmation card | The card's question, then "Say yes to confirm, or no to cancel." ("Say retake, or use this photo." for photo alignment, "Say yes to save, or no to cancel." for people) | Card with the same voice hint |
| Held turn with no speech for 8 s | Canceled cue | Card closes |
| 45 s with nothing said | "Listening paused. Hold two fingers to talk." | Gesture hints return |
| Phone link lost | "Phone disconnected. Reconnecting." | "Phone disconnected / Reconnecting…" |
| Phone link still lost after 20 s | | "Open MoCHI Glasses on your phone. It reconnects on its own." |
| Phone link back | "Phone connected." | |
| Visual assistant ready | "Visual assistant on. Ask about what you see. Say stop to go back to the Guide." | |
| Camera too dark, then usable | "The camera view is too dark. Turn toward the light." / "The camera view is clear now." | |
| Camera video stalls for over 3 s, then returns | "Camera video stalled. Waiting for it to come back." / "Camera video is back." | |

The setup phrases are prerecorded on the glasses (`app/src/main/assets/setup_voice`,
p23–p26), so they work without the phone. Live notices are spoken by the phone through the Guide
voice.

## Turn-taking

The listening microphone stays on the glasses (`HandsFree.kt`), and no audio leaves the glasses
until a turn starts. Two layers decide when a turn starts and ends.

### 1. `SpeechGate` on the glasses

`SpeechGate` (`shared/.../SpeechGate.kt`) reads 20 ms frames after a 110 Hz high-pass filter and
decides the following:

- **Noise floor.** The minimum frame level over 1.5 s, plus 3 dB.
- **Wearer level.** Learned from each finished turn (75th percentile of voiced frames) and saved
  on the glasses. Voice can start a turn only after one held turn has taught this level. Until
  then, a nearby voice cannot be told apart from the wearer's.
- **Start.** Needs:
  - 260 ms of loud frames within 400 ms;
  - loudness above −66 dBFS, the floor + 8 dB, and the wearer's level − 12 dB;
  - at least 3.2 dB of syllable rhythm. Fans, hum and steady crowd noise have none.
- **Interrupting the Guide.**
  - Needs 360 ms within 700 ms at 6 dB over the Guide's own echo.
  - The echo level is tracked from the first 600 ms of each playback, and the wearer's voice
    cannot raise it.
  - The glasses use the platform echo canceller (`VOICE_COMMUNICATION` with AEC).
- **Pre-roll.** Each turn starts with the 1.2 s before the start was confirmed, so the first word
  is kept.
- **End of turn.**
  - Ends after 1.9 s of silence by default.
  - The phone's live transcript shortens this to 0.75 s when the words read as a finished
    sentence, and lengthens it to 3.2 s when they end mid-thought ("about…", "and", a trailing
    comma).
  - Silence is measured against max(floor + 9 dB, wearer − 22 dB), on a 100 ms average.
- **Discard and limits.** Turns with under 360 ms of voice (a cough, a click) are discarded.
  Turns stop at 60 s.
- **Answer mode.** While a confirmation card waits for yes or no, a single short word is enough:
  160 ms of loud speech starts a turn, and 160 ms of voice sends it. A cough that slips through has
  no words, so the phone drops it.

### 2. The phone

- **Live transcript.** `LiveCaption` runs a realtime transcription with near-field noise
  reduction beside each turn. After each segment it sends the glasses a `turnHint` (`complete`,
  `unfinished` or `end`).
- **Backstop.** If the glasses miss the end, the phone ends the turn when the transcript has not
  changed and server VAD hears nothing:
  - after 1.5 s when the words read finished;
  - after 2.6 s when unclear;
  - after 4 s when unfinished.
- **Empty turns.** A voice-started turn whose transcript is still empty after 1.2 s is dropped
  quietly.
- **Confirmation answers.** While a confirmation is pending, the reply is matched locally:
  - yes or no, when the whole reply (at most 5 words) is an answer, such as "okay, go ahead" or
    "no thanks" (`shortVoiceAnswer`); "okay, what is this?" is not;
  - retake or use the photo, for alignment.

  Anything else goes to the Guide.

### Visual assistant

In hands-free mode the Visual assistant always uses its live microphone, not two-finger taps.
Saying "stop" or "go back" calls `return_to_guide`, and hands-free listening resumes.

The live microphone sends only the wearer's voice (`WearerVoiceFilter`). The same gate decides
when the wearer is speaking, using the level learned in held turns. Each turn is sent with the
moment before the onset and followed by 1.2 s of silence, so the model's own turn detection closes it.
Nearby conversations and the echo of the model's reply stay on the glasses, so they neither start
replies nor cut off what the model is saying.

- **Pausing.** Within about 60 ms of what sounds like the wearer starting (`SpeechGate.onset`), the
  glasses pause the reply in place and show Listening with the microphone level. If no turn follows
  within 0.8 s, the reply plays on from where it paused.
- **Interrupting.** When the gate confirms the wearer, the glasses stop the reply at once and
  play the listening sound, as hands-free does for the Guide, and tell the phone (`liveWearerStart`).
  The phone stops taking reply audio until the model confirms the speech. If the model does not
  hear speech within 4 s, replies resume.
- **On the HUD,** the card shows the microphone level instead of gesture hints, as in a Guide conversation.
- **On the radio,** the wearer's voice is sent as μ-law binary packets (`liveVoiceUlaw`, 16 KB/s,
  about a third of Base64 PCM), so the camera video keeps its share of the Bluetooth link while
  the wearer talks and walks. The model's reply comes back as μ-law too (`pcmBlock` with `ulaw`,
  about half its 16-bit size); other speech keeps 16-bit samples.
- **Cost.** The phone turns a decoded frame into an upright JPEG about three times a second, on its
  own thread and only when the previous one is done. The HUD waveform redraws only when a bar moves
  by a pixel or more. Each side logs what it sends per message type every 10 s
  (`adb logcat -s LinkStats`).

The model speaks on its own only when the view changes in a way that matters for the wearer's goal
(Gemini Live proactive video). The instruction (`VISUAL_SESSION_POLICY`) keeps it silent otherwise:
no status updates, no "still looking", no repeats.

## Tests

- **Unit tests.**
  - `./gradlew :app:testDebugUnitTest` runs `SpeechGateTest`, `WearerVoiceFilterTest` and `MuLawTest`, which use synthetic speech, crowd,
    fan, echo and cough signals.
  - `./gradlew :companion:testDebugUnitTest` runs `TurnPacingTest`, for how a transcript reads.
- **On devices.** These were checked on the OnePlus 9 Pro and Rokid glasses at glasses volume 1,
  with crowd babble mixed into the microphone digitally (about −58 dBFS):
  - **Turns:**
    - no turn starts from the crowd alone;
    - a held turn;
    - a sentence with a 2.2 s pause in the middle arrives as one turn;
    - interrupting the Guide three times;
    - "Add that session to my plan" → "Yes." confirms.
  - **Hands-free off and back on:**
    - the idle pause;
    - gesture mode with hands-free off;
    - link loss and reconnect announcements.
  - **Visual assistant by voice:** started by voice, the ready notice, and stopped by voice.

### Checking levels

For per-frame levels, run `adb shell setprop log.tag.HandsFree VERBOSE`.

## Limits

- **Wearer level from synthetic speech.** The levels were tuned with synthetic speech mixed in at
  a near-field level (about −25 dBFS). A real wearer's voice at the glasses microphone has not been
  measured yet. The gate adapts to the level it learns from the first held turn, but a
  real-voice check, quiet and in a crowd, is still needed.
- **Nearby talkers.** Rejection relies on the wearer being clearly louder than the talker. A talker
  about 1 m away measured about −47 dBFS here. Someone shouting next to the wearer can still
  start a turn.
- **Folding the glasses.** On Rokid glasses, folding the arms makes the system assistant
  force-stop third-party apps that hold a task. The HUD closes its windows when the glasses come
  off, so it survives a fold; see [connection.md](connection.md).
