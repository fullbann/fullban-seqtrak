# Fullban SEQ-TRAK

A free web app that replaces Yamaha's SEQTRAK app: mixer, sounds, DX (FM) editor, FX, step sequencer, piano roll, clip launcher and an M-One page. Works on a tablet, phone or PC.

**Open it:** https://fullbann.github.io/fullban-seqtrak/

## What you need
- **Chrome** on Android or PC (or Edge on PC). Bluetooth won't work in Safari or on iPhone/iPad - USB-MIDI on a PC still does.
- The https link above. Use *Install app* (or *Add to Home screen*) and it runs like a normal app and works offline once loaded.

## Connect
- **Bluetooth:** on the SEQTRAK hold **ALL** and press **SWING** (the meter lights white for 30 seconds), then in the app tap **MIDI → Connect Bluetooth**. Do **not** pair the SEQTRAK in your system Bluetooth settings first.
- **USB:** plug the SEQTRAK in, then **MIDI → Scan USB**.

### The "turn on Bluetooth data?" popup
The SEQTRAK has a setting (Bluetooth SysEx) that decides whether it sends anything back over Bluetooth. If it is off, the app can talk to the unit but sees no track names, pads or follow-along. The app notices and asks to switch it on - say **Yes**. It only needs doing once per unit.

## What it does
- Mixer, sound editing, DX editor, FX and M-One pages that follow the unit.
- Clip launcher: tap a clip to launch it (picks that track too), double-tap a filled clip to launch and play, double-tap an empty clip to create it. Press-and-hold a clip for Piano roll / Step / Copy / Paste / New / Retro / Delete. **STOP ALL** and scene buttons under the grid. Drag up/down on a clip = that track's volume, left/right = pan. The ⛶ button makes the launcher full screen (with track names). Middle-click a clip (PC) = mute. **Space** plays/stops on the Sequencer page. **SWING** knob (next to BPM on the Sequencer page) sets the project swing, -58 to +58 like the unit's SWING button; drag up/down, double-tap = 0.
- The project's name shows in the top bar; double-tap it to rename the project on the SEQTRAK.
- Piano roll with touch: draw, select (drag a box), drag the highlight to move, copy/paste, pinch to zoom, two fingers to pan.
- **Retrospective record** (Settings, off by default): keeps the last 8 bars you play on the unit; *Retro* in a clip's menu writes them into that clip and sets its length to the bars played.
- **Sounds without M1:** on **MAIN MIX**, tap a track's name to open its sound panel and pick from Yamaha's built-in (AWM2) sounds. When you turn a track into a synth track the app asks "AWM2 or M1?" - choose AWM2 if you don't have the M1 sounds. Everyone can do this.
- **M-ONE page:** needs the 100 M1 sounds already installed on your SEQTRAK. If they aren't, the app says so and the page won't do anything useful - use MAIN MIX instead.
- **Your own M-One sounds:** on the library page tap **IMPORT BANKS** and pick your own `.syx`, `.m1b` or `.m1lib` files (several at once is fine). They are stored in your browser on that device only - nothing is uploaded or shared, and no sound banks come with the app.
- Supports your MIDI controller - plug it in and use it the way you normally would.

## Updating
The page updates itself. If something looks old, refresh twice. The version is shown in the credit line at the bottom of Settings (e.g. `v9ao`) - please quote it when reporting a problem.

## Known quirks (beta)
- Retrospective record, STOP ALL and the controller support are new and lightly tested.
- The unit only lets a clip's notes be read while that clip is selected, so "which clips have notes" is found by SCAN CLIPS (stopped only); the app remembers the result.
- Clips you make with *New* are remembered on that device only. **CLEAR MADE** forgets them.
- The SEQTRAK sometimes drops a request; the app retries, but if a page looks empty, press the page's refresh or reconnect.

## Problems / feedback
Open an [Issue](https://github.com/fullbann/fullban-seqtrak/issues) and include: the app version, which unit/firmware, Bluetooth or USB, and what you pressed. **Settings → MIDI log** (turn on, repeat the problem, screenshot) helps a lot.

## Credits
v9aw: project name, full-screen launcher, clip drag, Space play/stop, mute follow and a Bluetooth status fix - ideas and code from [swazi-71](https://github.com/swazi-71) (thanks!).

Parameter addresses come from the community protocol docs: [jaeggerr/seqtrak-docs](https://github.com/jaeggerr/seqtrak-docs).

Made by **Fullban** · built with **Claude**. Not affiliated with Yamaha; SEQTRAK is a Yamaha trademark.

## Build (for tinkerers)
The file served here is the single bundled `index.html`, built from `src/`. Edit `src/`, then run `cd src && python build.py ../index.html`. `python src/verify.py` rebuilds and checks the result is identical to the shipped `index.html`, so the two can't drift apart again.
