# The camera: one look, or the Visual assistant

The Guide uses the camera in two ways. They differ only in how long the camera stays on.

| | One look | Visual assistant |
|---|---|---|
| What the model gets | One high-resolution photo and the wearer's question | Live video at about 1 fps, the wearer's voice, and a goal |
| When the Guide uses it | A one-time question: "What does this poster say?" | Anything ongoing or proactive: "tell me when", "as I walk", "keep an eye out for Dana Lee" |
| Guide tool | `look` (`focus`: poster, slide, people, scene or auto) | `start_visual_assistant` (`argument`: the goal; `watch_for`: a person's name) |
| Model | OpenAI, the Guide itself (`Guide.describe`) | Gemini Live (`GeminiLive`) |

There are no other camera modes. Posters, people and finding a named person are goals of the one
Visual assistant, not separate modes.

## One look

- `focus` picks the reading's guidance: a poster reads its title, contribution and author line
  (`readCredits`); people reads badges and positions. With `auto`, the reading decides from the photo
  and reports `kind`, and the result is filed like a reading of that kind.
- On the phone, **Take a look** is `auto` and is the large button of the **Look once** group. Under
  "Or ask for one thing" are Read poster, Describe slide, Describe scene and People in view: the
  same look with its request filled in, so one tap needs no words.
- **Context.** A reading gets the photo, the wearer's profile, the request, and the last four turns as
  labeled text (`readingContext`), only to resolve "this" or "that author". Given the whole
  conversation as chat turns, a reading once described the conversation as a chat on the screen.
- A one-time question about a poster stays a look even if the model starts the Visual assistant
  (`routeVisualTool`).

## Visual assistant

- **Goal.** The goal is the wearer's own words. With no goal, the assistant starts anyway and asks,
  in its own voice, what to watch for. With a goal, it says in one sentence what it will watch for
  (`readyPrompt`).
- **Changing the goal.** Whatever the wearer says next goes to the assistant. A new goal ("now only
  tell me about multiples of ten", "keep an eye out for Dana Lee") calls `set_goal` in the same
  session: no new mode, camera or voice. A `watch_for` name starts or stops the badge detector
  (`watchTarget`).
- **Other requests.** The assistant answers program questions itself (`find_author_sessions`,
  `search_program`, `read_program_details`, `read_plan`) and keeps watching. It hands a plan change
  (`ask_conference_guide`) or a detailed still reading (`inspect_current_view`) to the Guide.
  "Stop" or "go back" calls `return_to_guide`. Back in the Guide, the conversation ends with a note
  that the session is over and the camera is free (`visualEndedNote`), not with the wearer's "stop",
  which the Guide would otherwise read as a request still waiting.
- **No live caption.** Gemini Live sends the wearer's transcript only when they finish speaking, so
  the Listening card shows no words. A second recognizer would need its own audio upload beside the
  live session; it is left out to keep replies fast.
- **One voice.** The assistant says everything in the session, including when the badge detector
  finds the person (`announceTarget` asks the live model to say it). The phone speaks only when
  the live model cannot: the camera is too dark, or the session has no native audio.
- **Goals on the phone.** In the **Keep watching** group, **Start Visual assistant** starts with no
  goal. Under "Or start with a goal" are Find posters for me and Find people to meet, which start it
  with that goal filled in (`POSTER_GOAL`, `PEOPLE_GOAL`). While it runs, the heading reads "Change
  the goal", the current goal has a check, and tapping the other changes the goal of the same
  session (`startVisual` asks the live model, which calls `set_goal`).
- **One list, not a grid.** Each group is one column: the main action is a large filled button, and
  the choices are list rows with a title and one line of what they do. Read in order, a screen
  reader hears the main action, then a heading, then the choices. Both groups fit on one screen.
- **Context.** The instruction carries the goal, the wearer's profile (up to 1,500 characters) and
  the last ten turns of the conversation (`visualInstruction`). How to serve common goals is in
  `VISUAL_GOAL_GUIDANCE`; when to speak is in `VISUAL_SESSION_POLICY`.

Voice turn-taking, interruptions and the radio are in [hands-free.md](hands-free.md#visual-assistant).
