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

The colors work without any setup. To also see context use, model and account limits in the bottom bar, add this to `~/.claude/settings.json` with your own path:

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

- **Quitting stops what is running.** The windows come back next time, but as fresh shells. Run `claude --continue` in one to pick up its last conversation.
- **It adds no network calls of its own.** It is a terminal: it works out each state from the window title, the text on screen and the running process. Window names and folders are saved on your computer only.
- **A Claude Code update can break the colors** if it changes the title or the on-screen text they are read from.

## Development

```sh
npm test        # unit tests
npm run e2e     # drives the real app and Claude Code against a fake API, so it uses no quota (needs jq)
```

The app is Electron, [xterm.js](https://xtermjs.org/) and [node-pty](https://github.com/microsoft/node-pty). The state rules are in [`src/state.mjs`](src/state.mjs) and the layouts in [`src/layout.mjs`](src/layout.mjs).

<sub>An independent project, not made or endorsed by Anthropic.</sub>
