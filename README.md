# Thin Walls

A caretaker, a lantern, an old Ontario walk-up, and a domovyk asleep on the stairs. He is the house spirit and he can hear your heart. Your live pulse and breathing, read by the [Presage SmartSpectra SDK](https://smartspectra.presagetech.com/docs) from an ordinary camera, are the only controls. One round takes about two minutes.

![The stairs: the caretaker stops on a loose stair while the domovyk lifts one ear](docs/stairs.jpg)

## Play

You need Linux x64/arm64 (glibc 2.35+), macOS on Apple Silicon or Windows x64, Node.js 22+, a webcam and a free [SmartSpectra API key](https://physiology.presagetech.com/).

```bash
git clone https://github.com/ctmakc/thin-walls.git && cd thin-walls
npm ci
cp .env.example .env      # paste your key after SMARTSPECTRA_API_KEY=
npm start                 # then open http://127.0.0.1:4848
```

On Linux and macOS `./play.sh` does the install, start and browser opening in one go.

Sit about an arm's length from the camera, light on your face, head and chest in the picture. Sound is worth turning on: the heartbeat you hear runs at your measured pulse.

## The round

| Where | What happens | What decides it |
|---|---|---|
| The street (32 to 50 s) | You sit and breathe normally. Windows light up one by one | Median pulse and breathing rate become your baseline |
| The stairs | You climb past him. Halfway up a stair creaks and you have to stand still | You climb while pulse and breathing stay at your baseline or lower. Running above it wakes him: one ear, then both, then he is on his feet |
| The boiler | It kicks and takes the lights. The needle on the dial is you | The needle has to come back within 4 beats of your baseline and stay there. It kicks once more on the way |
| Kitchen, 4B | He is already at the table | Your live chest trace has to keep his rhythm, 3 breaths a minute slower than your resting rate. Out of step for long, the kettle starts to sing and he starts to mind |

All comparisons are with your own baseline from the same round. No absolute number counts as good or bad.

When the signal drops (no face, too dark, too much motion, no fresh reading) the clock stops and the game shows what to fix. It never fills in a value. If the camera cannot read your chest for ten seconds, the game says so, leaves breathing out of that room and goes on with your pulse alone. The next room tries your breathing again.

## Your body in the picture

Nothing on screen moves by itself if it claims to be you.

- The lantern beats at your measured pulse and turns red as it climbs above your baseline. The heartbeat you hear is the same number.
- The walls and the caretaker swell with your chest trace, and he breathes out frost when you do.
- The strip of linen under the scene is a *rushnyk*, a Ukrainian embroidered cloth. Your breathing is cross-stitched on it in red as it is measured. In the kitchen the domovyk's rhythm is pricked ahead of you in grey. No reading, no stitches.
- When the round ends you get the whole cloth: every breath in red, pulse above your own rest in black.

## How the picture is made

The house is a two-block linocut, printed again for every frame. The drawings were made with an image model from written briefs. [`tools/cut.py`](tools/cut.py) turns each one into three things: how readily a spot is carved, a gouge pattern that follows the form (line integral convolution) and a flat colour block cut by hand as polygons ([`tools/blocks.json`](tools/blocks.json)). The shader in [`web/press.js`](web/press.js) prints colour only where tone times light beats the gouge pattern, so the lantern really carves the room out of black ink. Staging is in [`web/scene.js`](web/scene.js), the cloth in [`web/stitch.js`](web/stitch.js), the sound of the house is synthesised in [`web/audio.js`](web/audio.js).

## How the SDK is wired in

```
browser tab                    local Node server (127.0.0.1)          
getUserMedia 640x480 30 fps -> WebSocket -> sendFrame() -> SmartSpectra SDK
game rules <- pulse, breathing rate, chest trace, validation hint <- events
```

- [`server/server.mjs`](server/server.mjs): `useCustomInput()`, `sendFrame()`, the `metrics`, `validationStatus` and `error` events. Only chest breathing, breathing rate and pulse rate are requested.
- [`web/signal.js`](web/signal.js): camera capture and frame transport.
- [`web/game.js`](web/game.js): the rules, as pure functions. `npm test` checks them with synthetic numbers.

## Recording mode: play in a phone or desktop browser, get the round as a video

`server/public.mjs` serves the same game behind a secret path, so someone without the code can play one round. The page composes the game, the player's camera picture and the live readings into one video in the browser (no microphone) and uploads it to the server. Put an HTTPS proxy or tunnel in front of it, since browsers only open cameras on HTTPS.

```bash
SMARTSPECTRA_API_KEY=... LINK_SECRET=$(openssl rand -hex 24) \
PUBLIC_ORIGIN=https://your.host DATA_DIR=/var/lib/thinwalls MAX_SESSIONS=6 npm run record-server
# the page is https://your.host/r/<LINK_SECRET>/
```

Run it under a service manager that restarts on failure (systemd `Restart=on-failure`). The SDK keeps memory after a session, so between rounds a process above `FRESH_MB` (400 by default) exits with code 75 and is started again. Round counter and videos are on disk.

The API key stays on the server. The number of rounds is capped, one round runs at a time, uploads are limited to 150 MB and pick up where they stopped after a break, files are written with mode 600 and there is no route that serves them back. [`server/frames.mjs`](server/frames.mjs) passes frames to the SDK asynchronously: with the synchronous `sendFrame()` the server deadlocked after about 300 frames on our Linux host.

## Check the SDK without a camera

```bash
npm run check:clip -- path/to/face-video.mp4 40   # needs ffmpeg; spends credits
```

This prints what the SDK returns for a recorded video. Those are readings from a recorded clip, not from a player.

`?sim=1` in the address drives the local game with arrow keys for development. For the recording server, `SIMULATED_SDK=1` swaps in [`test/fake-sdk.mjs`](test/fake-sdk.mjs) with a calm, nervous, lost-signal, pulse-only or fidgety player. Both print a red SIMULATED label on the screen, and the recorder prints it into the video.

## Consent and data handling

### Local mode (`npm start`)

- The camera stays off until you press "I agree, turn on the camera". The browser then asks for its own permission.
- Frames travel from the tab to the server on your own machine and are handed to the SDK in memory. The app does not write frames or readings to disk, does not log them and has no database or analytics.
- Readings live in the page's memory until the round ends or the tab closes.
- The SDK connects to Presage's service to authenticate the API key and account for usage. See Presage's privacy policy for what the service keeps.
- SDK telemetry is turned off (`enableTelemetry: false`).
- No AI service receives anything from the game.
- "Stop, camera off" ends the SDK session and stops the camera tracks.
- The server listens on 127.0.0.1 only and accepts the WebSocket only from its own page.

### Recording mode

- The first screen says, before anything is turned on, that the video with the player's face will be published in a public contest entry. Pressing the start button agrees to that, then the browser asks for camera permission. Only an adult who is in front of their own camera and agrees should press it.
- Camera frames go over HTTPS (TLS may end at your proxy or tunnel provider) to your server as JPEG and are handed to the SDK in memory. Frames and readings are not stored separately or logged. The server logs frame counts and timing.
- The finished video does contain the face and the readings. It is kept in the browser's storage until the upload succeeds and then deleted there. The uploaded file stays on your server, readable only by the service account. The player can save a copy. Delete it from the server if the player asks.
- "Stop and do not send" turns the camera off and discards the recording. Switching away from the tab ends the round, and the page asks the player whether to send what was recorded or delete it.
- The microphone is never requested. SDK telemetry is off. No AI service receives anything.

This is a game. It is not a medical device, it does not diagnose or treat anything and it must not be used for health decisions. Play only with a person who knows the camera is on and agreed to it.

## Credits

SmartSpectra SDK by Presage Technologies. Londrina Solid and Sofia Sans fonts (SIL OFL, via Fontsource). `ws`, `koffi` and `@julusian/jpeg-turbo` (MIT). Drawings: image model, then our own cutting and printing code. All sounds are generated by code in this repository.
