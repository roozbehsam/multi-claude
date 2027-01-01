<h1><img src="assets/icon.png" width="36" alt=""> Multi Claude</h1>

**All your Claude Code sessions on one screen. The color of each window tells you which one needs you.**

![Demo: ten sessions on one screen, changing color as they work, finish, ask and fail](docs/demo.gif)

<sub>Recorded from the simulated demo below. The app uses the same layouts and colors with your real sessions.</sub>

**[▶ Try the interactive demo in your browser](https://roozbehsam.github.io/multi-claude/concept.html)** (simulated sessions, nothing to install)

## Why this exists

Claude Code can work on a task for minutes at a time, and waiting for it is dead time. So you open a second session for another task, then a third, and soon you have ten.

Now the waiting is solved, but managing the sessions is the new problem:

- They are spread across terminal windows, tabs and workspaces, so you keep switching just to check on them.
- One finished five minutes ago and you didn't notice.
- One has been stuck on "Do you want to proceed?" the whole time.
- One hit an API error and stopped.

Multi Claude puts every session in one full-screen window. The one you are using is big, the others stay visible around it, and you can see what each one is doing without reading a word.

## What the colors mean

| Color | Meaning |
| --- | --- |
| ⬜ Light | Working |
| 🟩 Green | Finished, and you haven't looked at it yet |
| 🟧 Amber | Waiting for you: a permission, a question or a password |
| 🟥 Red | API error, login needed, or disconnected and retrying |
| ⬛ Dark | Idle |

## Features

- **Click to grow.** Click any window and it becomes the big one. The order never changes, so you always know where to look.
- **Jump to what needs you.** <kbd>F3</kbd> goes to the next window that is waiting, then to errors, then to finished ones.
- **Two layouts.** Grow in place, or keep the big window on the left.
- **One status line for everything.** Git branch, folder, context use and model of the big window, plus your 5-hour and 7-day limits. [Needs a small setup step](#status-line).
- **Context warning.** A small window shows its context use once it reaches 80%.
- **Attention count.** The window title shows how many sessions need you, and the taskbar entry flashes when a new one does.
- **Text size.** Make all text bigger or smaller with the A− and A+ buttons or the keyboard. The size is remembered.
- **Named windows.** Double-click a name to change it. Names, folders and layout are restored the next time you start the app.
- **Pick up where you left off.** After a restart, each window shows the name and ID of its last Claude session. Double-click the ID to copy it, then run `claude --resume <ID>`. [Needs the status line step](#status-line).
- **Your own environment variables.** Add and remove them in the settings (the sliders button), for example `ANTHROPIC_API_KEY`. New windows start with them.
- **Real terminals.** Every window is your normal shell, so other commands work too, and long ones also turn green when they end.

## Install

Multi Claude runs on **Linux only**, because it reads `/proc` to see what each terminal is doing. You need:

- Node.js and npm
- Build tools for `node-pty` (on Ubuntu or Debian: `sudo apt install build-essential python3`)
- [Claude Code](https://claude.com/claude-code)

```sh
git clone https://github.com/roozbehsam/multi-claude.git
cd multi-claude
npm install
npm start
```

Then type `claude` in any window. Use `npm start -- --windowed` if you don't want full screen.

To start it from anywhere, link it into a folder on your `PATH`:

```sh
ln -s "$PWD/bin/multi-claude" ~/.local/bin/multi-claude
```

> [!NOTE]
> Electron's sandbox needs a helper owned by root. Without it, the app starts with `--no-sandbox`. To turn the sandbox on:
> ```sh
> sudo chown root node_modules/electron/dist/chrome-sandbox
> sudo chmod 4755 node_modules/electron/dist/chrome-sandbox
> ```

### Status line

The colors work without any setup. To also see context use, model and account limits in the bottom bar, and to get your sessions back after a restart, add this to `~/.claude/settings.json` with your own path:

```json
{
  "statusLine": {
    "type": "command",
    "command": "sh /path/to/multi-claude/scripts/statusline.sh"
  }
}
```

If you already have a status line script, keep it and put this at the top instead. It only takes effect inside Multi Claude:

```sh
if [ -n "$MC_STATUS_FILE" ]; then
  cat > "$MC_STATUS_FILE.$$" && mv -f "$MC_STATUS_FILE.$$" "$MC_STATUS_FILE"
  exit 0
fi
```

## Use your phone

Leave the PC, keep working from your phone. You see the list of sessions with their colors, open one, answer its questions, send prompts, and start new ones. It is a web page you can add to your home screen, not a terminal app.

The PC and the phone both connect to a small relay on a server, so your PC needs no fixed IP address and no open port. It is off until you turn it on.

**Connect your PC:** press the phone button at the bottom right, type the server's address and password, and scan the code with your phone. Multi Claude remembers the server and connects to it each time it starts.

**Speak instead of typing.** Open a session, tap the microphone, speak English, and tap it again. The text appears in the message box, and nothing is sent until you press Send. The first tap downloads the speech recognizer (about 36 MB) from your server; after that it stays on the phone. Your voice never leaves the phone. Browsers allow the microphone only on `https` addresses.

**Set up a server** (needs Docker). Copy the `relay` folder there, then:

```sh
cp .env.example .env     # choose a password in it
docker compose up -d --build
```

The relay listens on `127.0.0.1:8787`. Put your HTTPS web server in front of it and let it pass WebSocket connections. To try it only inside your home network, set `BIND=0.0.0.0` in `.env`, and use `localhost:8787` as the address on the PC that runs it.

**Several people can share one server.** Give them the address and the password. Each phone reaches only the PC whose code it scanned.

- **Whoever controls the server could control the PCs connected to it.** Messages are encrypted on the way, but not from the server itself. Share it only with people who trust you with that.
- **A paired phone can run commands on your PC.** Remove a lost phone under the phone button.
- **The PC has to stay on, with Multi Claude open.** It asks the system not to sleep while phone access is on. Closing a laptop's lid may still put it to sleep.
- **An open session takes the size of the phone.** Click it or type in it on the PC to take it back.

## Keys

| Key | Action |
| --- | --- |
| <kbd>F3</kbd> | Next window that needs you |
| <kbd>Alt</kbd>+<kbd>1</kbd> … <kbd>0</kbd> | Go to window 1 to 10 |
| <kbd>Ctrl</kbd>+<kbd>Tab</kbd> / <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>Tab</kbd> | Next / previous window |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>T</kbd> | New window in the same folder |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>W</kbd> | Close window |
| <kbd>F2</kbd> | Rename window |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>C</kbd> / <kbd>V</kbd> | Copy / paste |
| <kbd>Shift</kbd>+<kbd>Enter</kbd> | New line in the prompt |
| <kbd>Ctrl</kbd>+<kbd>+</kbd> / <kbd>-</kbd> / <kbd>0</kbd> | Bigger text / smaller text / normal size |
| <kbd>F11</kbd> | Full screen on or off |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>Q</kbd> | Quit |

## Good to know

- **Quitting stops what is running.** The windows come back next time as fresh shells that show the ID of their last Claude session.
- **It adds no network calls of its own**, unless you turn on [phone access](#use-your-phone). It is a terminal: it works out each state from the window title, the text on screen and the running process. Window names, folders, session IDs and your environment variables are saved on your computer only. The variables are in a file only your user can read, but they are not encrypted.
- **A Claude Code update can break the colors** if it changes the title or the on-screen text they are read from.

## Development

```sh
npm test        # unit tests
npm run e2e:phone  # the same with the relay and Chrome as the phone
npm run e2e     # drives the real app and Claude Code against a fake API, so it uses no quota (needs jq)
```

The app is Electron, [xterm.js](https://xtermjs.org/) and [node-pty](https://github.com/microsoft/node-pty). The state rules are in [`src/state.mjs`](src/state.mjs) and the layouts in [`src/layout.mjs`](src/layout.mjs).

Voice input uses [TinyASR](https://github.com/dkaraush/tinyasr) (Apache 2.0) and [Silero VAD](https://github.com/snakers4/silero-vad) (MIT). `node relay/get-voice.mjs` downloads them for a relay without Docker and for the tests.

<sub>An independent project, not made or endorsed by Anthropic.</sub>
