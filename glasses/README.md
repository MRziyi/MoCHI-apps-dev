<p align="center">
  <img src="companion/src/main/res/drawable-nodpi/mochi_mark.png" alt="" width="160">
</p>

<h1 align="center">MoCHI Glasses</h1>

<p align="center">
  A conference guide for blind and low-vision attendees, on an Android phone or Rokid AR glasses.
</p>

<p align="center">
  <img alt="Android 10 or newer" src="https://img.shields.io/badge/Android-10%2B-3DDC84">
</p>

MoCHI Glasses is a research project. Its assistant, **the Guide**, is a voice you talk to. It knows the conference program, reads posters and slides through the camera, and helps you find and remember the people you meet. Use it on a phone alone, or with Rokid glasses for hands-free access to the camera, microphone, speaker and display.

<p align="center">
  <img src="docs/images/plan.png" alt="My plan: the sessions you planned, by day, with overlapping sessions marked" width="240">
  <img src="docs/images/glasses.png" alt="The Glasses tab: Look once and Keep watching, each a large button above a list of specific requests, in the dark theme" width="240">
  <img src="docs/images/settings.png" alt="Settings, grouped into Conference, You, Guide and Device" width="240">
</p>

## What you can do

- **Plan your conference.** Ask for a briefing, find talks by topic or author, and keep a personal plan. Overlapping sessions are flagged.
- **Read posters and slides.** Ask the Guide to read a poster or explain a slide, ask follow-up questions, and save what matters with your own note.
- **Know your surroundings.** Ask what is in front of you, or turn on the Visual assistant and tell it what to watch for: posters that match your interests, people nearby, or one person you want to find. Change the goal any time by saying so.
- **Meet people.** The Guide reads name badges, finds a person's work in the program, and keeps a list of people to meet.
- **Pick up where you left off.** Every conversation is kept on your phone, so you can review it or continue it later.

The app works with TalkBack, follows your phone's font size, and has light, dark and high-contrast themes.

## Get started

### What you need

- An Android phone with Android 10 or newer.
- Optional: Rokid AR glasses (Android 12 or newer) paired with the phone over Bluetooth.
- An OpenAI API key for the Guide. For the Visual assistant, a Gemini API key as well.

### Install

1. Build the APKs as described under [Build](#build).
2. Install the phone APK, `phone/build/outputs/apk/debug/phone-debug.apk`.
3. For glasses, install the glasses APK with `adb install app/build/outputs/apk/debug/app-debug.apk`, and pair the glasses with your phone in Bluetooth settings.

### First launch

1. **Guided practice.** The app offers a hands-on practice of about eight minutes. It sets up the voice, glasses volume and talk style, then teaches every gesture and sound. You can skip it and repeat it later under **Settings → Guided practice**.
2. **Choose your device.** Under **Settings → Device mode**, choose **Glasses** or **Phone only**.
3. **Add your keys.** Under **Settings → Model services**, add your OpenAI key, and your Gemini key for the Visual assistant. Keys are encrypted with the Android Keystore and stay on your phone.
4. **Turn off Local debug.** New installs answer with built-in samples. Turn off **Settings → Advanced → Local debug** to use the live Guide.
5. **Load your conference.** Under **Settings → Program and plan**, choose your conference and sync its program.

### Talking to the Guide on glasses

| Talk style | How it works |
| --- | --- |
| **Hands-free** (default) | Hold two fingers on the touchpad until the rising tone, then just talk. Pause to send, talk over the Guide to interrupt, and answer its questions with yes or no. |
| **Tap to talk** | Tap with two fingers to talk and again to send. Swipe forward for yes and back for no. Suited to loud rooms. |

Change the talk style under **Settings → Voice and conversation**. Every state has a sound; **Interaction sounds** on the same page plays each one.

## Privacy

- Conversations, photos, notes and your plan are stored only on your phone. **Settings → Data and storage** exports or clears them.
- To answer you, what you say, the photos you ask about and your personal context are sent to the model providers you set up: OpenAI, and Google Gemini for the Visual assistant.
- The conference program comes from the ACM SIGCHI program service.

## For developers

### Build

You need JDK 17 and Android SDK Platform 35. Open the repository in Android Studio, or build from the command line:

```sh
./gradlew :phone:assembleDebug :app:assembleDebug
```

The debug APKs are written to `phone/build/outputs/apk/debug/` and `app/build/outputs/apk/debug/`. Add `-PcompanionLive=true` to start a new install with the live Guide instead of Local debug. Optional service settings are listed in [`local.properties.example`](local.properties.example).

### Test

```sh
./gradlew :companion:testDebugUnitTest :app:testDebugUnitTest   # JVM unit tests
./gradlew :companion:connectedDebugAndroidTest                    # on a connected phone
```

### Project layout

| Module | Contents |
| --- | --- |
| [`phone/`](phone) | The installable phone app: manifest, launcher icon and window theme |
| [`companion/`](companion) | The phone app itself: the Compose interface, the Guide, the conference program, the guided practice and local storage |
| [`app/`](app) | The glasses app: HUD, touchpad gestures, camera, microphone and speech |
| [`shared/`](shared) | Code used on both devices: the Bluetooth link, audio, interaction sounds and HUD cards |
| [`scripts/`](scripts) | Tools for copying and compressing glasses recordings, and for scripted demo runs |

The phone interface is built from shared components in [`Design.kt`](companion/src/main/java/org/mochiapps/glasses/companion/Design.kt). Its icons are Material Icons, copied into [`MochiIcons.kt`](companion/src/main/java/org/mochiapps/glasses/companion/MochiIcons.kt).

### Documentation

- [The camera](docs/camera.md): one look or the Visual assistant, and how the Guide chooses.
- [Hands-free conversation](docs/hands-free.md): voice turn-taking, interruptions and the sounds.
- [Guided practice](docs/wizard.md): the onboarding curriculum and how it is tested.
- [Integration names](docs/rename-inventory.md): identifiers that must not change.

## License

Copyright © 2026 MoCHI Glasses contributors.

MoCHI Glasses is free software: you can redistribute it and/or modify it under the terms of the [GNU Affero General Public License, version 3](LICENSE) (AGPL-3.0-only), as published by the Free Software Foundation. It is distributed in the hope that it will be useful, but without any warranty; without even the implied warranty of merchantability or fitness for a particular purpose. See the license for details.

If you distribute a modified version, or let people use one over a network, you must offer them its source code under the same license.

Third-party components and their licenses are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md); the phone app shows them under **Settings → Open-source licenses**.
