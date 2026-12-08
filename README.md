# Bar Deck

A macro deck for your BUSY Bar: pick an action with the wheel, press OK, and it runs on your computer. Start a new Claude Code session, open an app, a site or a folder, or run a script.

Bar Deck has two parts:

- **the app on the BUSY Bar**, the menu;
- **the companion on your computer** (`companion/bar-deck.mjs`), which knows what each button does and does it.

The bar sends only the id of an action. What it runs is set in a file on your computer, so nobody else on the network can make your computer run anything that is not in that file.

## Controls

| Button | What it does |
| --- | --- |
| Wheel | Goes through the actions |
| OK | Runs the action on screen: RUN..., then DONE, FAILED or NO PC |
| Start | Reads the list of actions again |
| Back | Quits |

## Setup

1. Start the companion on your Mac (Node 18 or newer, no `npm install` needed):

   ```sh
   node companion/bar-deck.mjs
   ```

   It prints the computer's address and a token, for example `192.168.1.10:8765` and `k3Fq9xLm2Pa7`.
2. Open the BUSY Bar's web page (http://10.0.4.20 over USB, or the bar's IP over Wi-Fi), then Apps > Bar Deck > Setup. Enter the address and the token.
3. Start Bar Deck on the bar.

The BUSY Bar and the computer must be on the same network.

## Your buttons

The companion reads `~/.bar-deck/actions.json`. It creates the file from `companion/actions.example.json` the first time it starts. Edit it, then press Start on the bar: the companion does not need a restart.

```json
{
  "actions": [
    { "id": "claude-new", "label": "New Claude", "color": "#D97757", "type": "terminal", "target": "claude", "cwd": "~/Projects/my-app" },
    { "id": "slack", "label": "Slack", "color": "#4A154B", "type": "open", "target": "Slack" },
    { "id": "lock", "label": "Lock screen", "color": "#FFD24A", "type": "shell", "target": "pmset displaysleepnow" }
  ]
}
```

| Field | Meaning |
| --- | --- |
| `id` | 1-32 letters, digits, `-` or `_`. The bar asks for an action by its id. |
| `label` | What the bar shows: ASCII, up to 40 characters. A label wider than the screen scrolls. |
| `color` | `#RRGGBB`, the stripe on the left of the screen. |
| `type` | `open`: an app name, a URL or a path, as macOS `open` takes it. `terminal`: a new Terminal window that runs `target` (`"app": "iTerm"` for iTerm). `shell`: runs `target` in the background, without a window. |
| `target` | The app, URL, path or command. |
| `cwd` | Optional: the folder to run in. `~` is your home folder. |

Up to 24 actions. To try one without the bar, run `node companion/bar-deck.mjs --test <id>`.

### Start the companion with your Mac

Save this as `~/Library/LaunchAgents/app.bardeck.companion.plist`, with the paths changed to yours, then run `launchctl load ~/Library/LaunchAgents/app.bardeck.companion.plist`:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>app.bardeck.companion</string>
  <key>ProgramArguments</key><array>
    <string>/opt/homebrew/bin/node</string>
    <string>/Users/you/bar-deck/companion/bar-deck.mjs</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
</dict></plist>
```

The first `terminal` action asks for permission to control Terminal: allow it in System Settings > Privacy & Security > Automation.

## Security

- The companion answers only devices on the local network (private addresses), and only with the right token.
- It runs only the actions in your `actions.json`, never a command sent over the network.
- The token is kept in `~/.bar-deck/token`. Delete the file and restart the companion to get a new one.
- The traffic is plain HTTP inside your network: anyone who can watch your Wi-Fi can see the token. Do not put actions that do harm into `actions.json`.

## Errors on the bar

| Screen | Meaning |
| --- | --- |
| SETUP | No address or token in Setup |
| NO PC | The companion did not answer: is it running, and are both on the same network? |
| TOKEN? | The token in Setup is not the companion's |
| NO ACTIONS | `actions.json` has no actions |
| Red dot in the corner | The last request failed; the menu is the one kept from before |

## Development



```sh
npm install
npm run build         # build the app into dist/io.github.jacks0n23.bardeck.tgz
npm run app:install   # install it on the BUSY Bar connected over USB
npm run app:run       # launch the installed app
```

The app's id is `io.github.jacks0n23.bardeck`, set in `src/appmeta/manifest.json`. An id is `<namespace>.<app>`, at most 32 characters, made of Latin letters, digits, underscores, dashes, and dots, and not starting with a dot. If yours still says `app.example`, change it to your own namespace before publishing.

## Layout

`src/` is the app — everything in it is yours to edit.

The entry point is `src/main.ts` (or `src/main.js`). The name is fixed: the build turns it into `scripts/main.js`, the file the BUSY Bar starts. Any imported modules are emitted as separate files alongside it in `scripts/`, unless `npm run build -- --bundle` inlines them.

`src/main.ts` is run from top to bottom, not imported: it starts the app by calling `main()` at the end and must not export anything. Imported modules can use standard exports.

```
my-app/
├── src/                          the app
│   ├── main.ts                   the entry point: function main(), called at the end
│   ├── appmeta/
│   │   ├── manifest.json         id, name, version, api_version
│   │   ├── settings.json         the settings screen — optional
│   │   ├── icon_front_8x8.png    front icon, 8×8 color — optional
│   │   └── icon_back_11x11.png   back icon, 11×11 grayscale — optional
│   ├── images/
│   ├── animations/
│   └── sounds/
├── shared/                       app-level helpers, imported as @shared/*
```

Both icons are optional; without them a default is used.

## Resources

Anything in `src/` that isn't a source file is copied into the package, sorted by what the BUSY Bar can read:

| Extension | Destination |
| --- | --- |
| `.png` `.image` | `images/` |
| `.anim` | `animations/` |
| `.snd` | `sounds/` |
| anything else | `resources/` |

A file in `src/images`, `src/animations` or `src/sounds` keeps its folder as long as the BUSY Bar reads its format.

`images/`, `animations/` and `sounds/` hold only those formats. An image, animation or sound in another format — `.jpg`, `.gif`, `.svg`, `.wav`, `.mp3` and the like — goes to `resources/`, and the build warns that the device cannot read it.

Everything the app draws goes through the layout helpers in `@busy-app/busy-lib`: build a tree out of `row` / `column` / `stack`, hand it to `render()`, and send the result with `device.DisplayDraw()`. The screen is 72×16 pixels.

## Input

`listen("input", handler)` delivers the device keys: `ok`, `start` and `back` with a `press` / `release` / `short` / `long` / `repeat` action, and `encoder` with a `delta` of `1` or `-1`. It returns an unbind function.

Use `short` as the default action for a button press: it fires once, after a normal press and release. `press` fires immediately on key down and is followed by `short`, so handling `press` as a tap can react twice. Use `long` and `repeat` for hold gestures.

## Commands

| Command | Description |
| --- | --- |
| `npm run build` | empties `dist/` and builds the package into `dist/io.github.jacks0n23.bardeck.tgz` |
| `npm run build -- --emit dir` | leaves the `io.github.jacks0n23.bardeck/` folder instead of the `.tgz` |
| `npm run build -- --emit both` | leaves the folder and the `.tgz` |
| `npm run build -- --out <path>` | builds into `<path>` instead, replacing only this app's package there |
| `npm run build -- --tgz-name <name>` | names the `.tgz`, e.g. `"{id}-{version}.tgz"` |
| `npm run build -- --no-minify` | readable output, for debugging |
| `npm run build -- --bundle` | inlines every module into one `main.js` |
| `npm run build -- --addr <host>` | sets the BUSY Bar address the app connects to, `localhost` by default |
| `npm run typecheck` | type-checks the app |
| `npm run app:install` | installs `dist/io.github.jacks0n23.bardeck.tgz` on the BUSY Bar; build it first with `npm run build` |
| `npm run app:uninstall` | removes the app from the BUSY Bar, keeping its settings |
| `npm run app:run` | launches the installed app |
| `npm run app:stop` | quits the running app |

The four `app:` commands talk to the BUSY Bar connected over USB. For a device connected over Wi-Fi, pass `--addr <host>` with its network IP address or hostname, and `--password <password>` if password protection is enabled:

```sh
npm run app:install -- --addr <host>
npm run app:install -- --addr <host> --password <password>
```

## Build output

The package folder is named after the app id:

```
dist/
└── io.github.jacks0n23.bardeck/
    ├── appmeta/manifest.json
    ├── scripts/main.js
    └── images/ animations/ sounds/ resources/
```

By default the build packs that folder into `dist/io.github.jacks0n23.bardeck.tgz`, with the folder itself at the root of the archive, and removes the folder; `--emit dir` keeps only the folder, `--emit both` keeps both. `--tgz-name` gives the archive another name; `{id}` and `{version}` in it are replaced with the manifest values.

## Releasing

Pushing a git tag matching the manifest `version` (e.g. `0.1.0`) builds the app and attaches `io.github.jacks0n23.bardeck-<version>.tgz` to a GitHub release. The release notes open with the app's name, id, version and API version. The release fails when the tag differs from the manifest `version`.

## Manifest

`src/appmeta/manifest.json` carries the app's identity and a couple of knobs (see the [apps documentation](https://github.com/busy-app/busybar-firmware/blob/dev/documentation/JavaScript%20Applications.dox.md)):

| Field | Description |
| --- | --- |
| `format_version` | manifest format, `1` — required |
| `id` | up to 32 characters — required |
| `name` | display name — required |
| `version` | semver, e.g. `1.0.0` — required |
| `api_version` | minimum BUSY Bar HTTP API version the app needs, e.g. `27.12.0` — required |
| `description`, `author` | free form, default `""` |
| `heap_size_kib` | memory for the app heap, 1–512, default 128 |
| `debug` | when true, shown only in developer mode, default false |

Raise `heap_size_kib` if the app runs out of memory.

## Node version

The app builds on Node 24 — the version in `.nvmrc` and the range `engines` allows. Node 26 breaks the build and is excluded. With `fnm` or `nvm` installed, `fnm use` / `nvm use` picks the right one up from `.nvmrc`.

## Settings

To give the app a settings screen, add `src/appmeta/settings.json` describing the fields, then read the stored values:

```ts
import { loadValues } from "@shared/settings";

const values = await loadValues();
```

`loadValues()` asks the BUSY Bar, which answers with every field: the saved value, or the field's `default` from `settings.json`. It returns `null` only when the app has no settings file or the BUSY Bar did not answer.
