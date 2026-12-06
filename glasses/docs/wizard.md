# Guided practice

On first launch, the phone app runs a short setup and a hands-on practice. It teaches every
gesture and every sound of the glasses by function, in about eight minutes. The learner tries each
control and hears at once whether it worked. The practice works the same by sight (the HUD and the
phone screen) and by ear (narration, sounds and TalkBack).

The practice can be repeated from **Settings → Guided practice**. It never reaches the Guide or a
cloud model: replies are scripted, and speech is recognized on the phone with Vosk.

## Terms

- **The Guide** is the assistant. Every voice the learner hears is the Guide's.
- **Visual assistant** is the Guide watching through the camera continuously.
- A **goal** tells the Visual assistant what to watch for, such as posters that match the learner's interests or people nearby.
- **Hands-free** and **tap to talk** are the two talk styles.
- **Collection**, **Recent activity** and **My plan** are the phone's places.

## Setup (phone)

1. **Welcome.** The learner chooses one of:
   - Practice with my glasses.
   - I'll use my phone only.
   - Skip practice.
2. **Connect.** Choose paired glasses. A glasses app without practice mode is reported as out of
   date.
3. **Voice and volume.** The Guide's voice, the speech rate and the glasses volume. A sample plays
   on the glasses after each change.
4. **Talk style.** Hands-free (recommended, the default) or tap to talk. The choice sets
   **Settings → Voice and conversation → Hands-free conversation**, and the practice teaches that style.

## Curriculum

Each step:

1. explains one function;
2. asks the learner to try it;
3. responds to each attempt:
   - **Success:** the *done* sound, then the next step, which opens with brief praise or the
     meaning of the sound just heard.
   - **Wrong:** the *try again* sound and a specific correction, such as "That was a quick tap. Keep
     two fingers on the touchpad until the tone."

Two sounds in a row, such as *confirmed* and then *done*, are kept 0.65 s apart so each is heard on its
own.

With no action, the instruction is repeated after 20 s, and then at longer intervals. The phone
screen shows the step, the instruction, a mirror of the HUD and the words being spoken, with
**Repeat**, **Skip step** and **Leave practice**.

| Step | Hands-free | Tap to talk |
|---|---|---|
| Welcome | Plays the *done* and *try again* sounds | Same |
| Start a conversation | Hold two fingers until the rising tone | Same |
| Send | Talk; a pause sends | Talk, then tap with two fingers |
| Interrupt | Start talking while the Guide reads the long program | Tap while it talks, speak, tap to send |
| Answer yes | Say yes (a forward swipe also works). The HUD shows a check | Swipe forward. The HUD shows a check |
| Answer no | Say no (a back swipe also works) | Swipe back |
| Keep talking | The *listening* note, then the *waiting* pulses (the conversation is open); ask something else | The *waiting* pulses (the conversation is open, your turn); tap, speak, tap |
| Close | Say "that's all", or swipe back; the pulses stop | Swipe back; the pulses stop |
| What the Guide can do | Four parts, paced by voice: say "next" or "again" (two-finger swipes work too) | Four parts: swipe forward with two fingers for the next, back to hear it again |
| Visual assistant | Hold, say "start the Visual assistant", then say stop | Hold, say it, tap; then swipe back |
| Phone: Glasses tab | Tap Glasses (Camera on phone only) | Same |
| Phone: Read poster | One quick action from the phone; the reading plays on the glasses | Same |
| Phone: Collection, Recent activity, My plan | Tap each; one line on what each keeps, and how to import a plan | Same |
| All set | Says how to change the talk style and how to repeat the practice | Same |

The four parts of "What the Guide can do":

1. **The program:** topics, authors, planning, My plan.
2. **Reading:** posters and slides from a photo, with the *working* tick.
3. **Saving:** saving to Collection and People to meet, for use in later conversations.
4. **Picking up:** asking the Guide to continue an earlier conversation.

The closing step of the Visual assistant suggests goals: posters that match the learner's interests, and people they want to meet.

**Phone only.** The practice has the Welcome step and the phone chapter, narrated on the phone.

## What each sound means

| Sound | Taught in | Meaning |
|---|---|---|
| `PRACTICE_DONE` | Welcome | Practice: that step was right |
| `PRACTICE_RETRY` | Welcome | Practice: not the expected action |
| `VOICE_START` | Start | The Guide is listening (the microphone is open) |
| `VOICE_END` | Send | Your words were sent |
| `THINKING` | Send | The Guide is thinking |
| `ACCEPTED` | Answer yes | Confirmed |
| `CANCELED` | Answer no, Close | Canceled, or the conversation is closed |
| `LISTENING` | Keep talking (hands-free) | The Guide finished; just keep talking |
| `WAITING` | Keep talking | The conversation is still open: every few seconds while the Guide waits for you |
| `WORKING` | What the Guide can do, Visual assistant | Taking or reading a photo |

## How it works

- **`WizardEngine.kt`** is the curriculum: a coroutine script over `WizardIo`, with no Android code.
  Each step is an `ask` loop that judges events (gestures, speech, recognized words, phone screen
  events) as accept, retry with a line, or ignore.
- **`Wizard.kt`** runs it on the phone:
  - It connects `WizardIo` to the glasses' practice mode, or to the phone speaker in phone-only
    mode.
  - It recognizes the turn's audio with Vosk against the step's phrases.
  - While the step expects a short answer (yes or no, "that's all", "stop"), it puts the glasses in
    answer mode, so a single quick word starts and sends a turn.
  - It saves the current step, so practice resumes there:
    - after a lost link, when the glasses reconnect;
    - after the app restarts, with **Continue practice**.
- **`WizardScreen.kt`** is the setup and the practice mirror.
- **Phone chapter.** The real tabs and actions are spotlighted (`Spotlight.kt`). Their clicks reach
  the practice as `Ui` events.
- **The Guide.** It is off while the practice runs. When the practice ends, it starts idle.
- **Records.** Practice turns are saved in Recent activity as *Practice conversation*. They are
  never sent for automatic titling.
- **Glasses practice mode** (`CompanionService.kt`). The glasses report two-finger gestures and
  speech, and show, say and play what the phone sends. Speech is gated by `SpeechGate`, so a held
  turn (tap to talk) never ends on a pause.

| Phone → glasses | Glasses → phone |
|---|---|
| `practice {on}` | `practiceGesture {gesture, voicedMs}` |
| `practiceCard {label, text, gestures, listening, checked}` | `practiceSpeech {event: START·END·NO_SPEECH·DISCARD, voicedMs, bargeIn}` |
| `practiceSay {id, text}` / `practiceHush` | `practiceSaid {id, ok}` |
| `practiceCue {id, kind}` | `practiceCueDone {id}` |
| `practiceMic {mode: off·turn·auto·listen·send, stream}` / `practiceMicReset` | `practicePcm {pcm}` (while `stream`) |
| `volume {level}` | `volume {level, max}` |

## Tests

- **Unit tests.** `./gradlew :companion:testDebugUnitTest` runs `WizardEngineTest`. It plays the
  whole practice against simulated glasses and a learner who acts when the Guide goes quiet. It
  covers:
  - both styles, phone only, and resuming at a step;
  - every wrong gesture per step;
  - wrong and unrecognized answers;
  - silence, twice;
  - missed, wrong and closing interrupts;
  - Repeat, idle reprompts, and paging back in the skills tour, by voice or by swipe;
  - pulses while an open conversation waits, never over the learner's own words.

  Each run checks:
  - every step ends with the *done* sound;
  - every *try again* is followed by a spoken reason;
  - a microphone opened by a gesture plays the start tone;
  - every spoken answer ends with the sent tone;
  - two sounds in a row are at least 0.65 s apart.

  `-PwizardLog=<dir>` writes each run's transcript.
- **On devices.** Checked on a OnePlus 9 Pro with Rokid glasses (glasses volume 1):
  - a full hands-free run;
  - a full tap-to-talk run with 15 scripted mistakes;
  - a hands-free run with mistakes and a glasses link loss mid-step;
  - a phone-only run;
  - resuming after the phone app restarts.

## Limits

- **Synthetic voices.** Recognition and the wearer level were exercised with synthetic voices mixed
  into the microphone, not a real wearer.
- **Vosk phrases.** Vosk listens first for each step's phrases. When none is heard, it listens again
  for any words, so a quick "no" heard as "know" still counts. In "Start the Visual assistant", a
  second unrecognized attempt is accepted, so a recognition miss cannot block the learner.
- **Visual assistant.** The practice explains the Visual assistant and runs its start and stop.
  Live observation, proactive speech and goals are described, not run.
