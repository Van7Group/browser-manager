# Browser Manager

[Русский](README.ru.md)

A free Windows program for people who have many Chrome profiles. Your data stays on your computers: no server, no account, no telemetry. The program uses the network only to look for updates on GitHub (this can be switched off) and to connect your own two computers.

- **Profiles.** Open and close Chrome profiles from one list, see which ones are open, sort them into folders and categories, mark them with colors.
- **Notes and passwords.** Each profile has its own, and separate ones in every category. Passwords are encrypted.
- **Two computers.** Experimental. Join a second computer with a one-time code in a home or private network. Each workspace opens on one computer at a time.
- **AI agents.** Optional, off at first. A local agent can work in opened profiles through MCP or a plain HTTP API. See [docs/agents.md](docs/agents.md).
- **Looks.** 48 themes, light and dark, English, Russian, Ukrainian and Romanian.

## Install

You need Windows 10 or 11 and Google Chrome. Take one file from the [page of releases](https://github.com/Van7Group/browser-manager/releases):

- `BrowserManager-Setup-….exe` installs the program for you only, without administrator rights. It can update itself.
- `BrowserManager-Portable-….exe` runs without installation. It starts slower and is updated by hand.

**Windows shows a blue window "Windows protected your PC".** The program has no paid certificate, so Windows does not know it. Press **More info**, then **Run anyway**. Download it only from the releases of this repository. To be sure that the file is the right one, compare its SHA-256 with `SHA256SUMS.txt` of the same release:

```powershell
Get-FileHash .\BrowserManager-Setup-0.2.0.exe
```

## Good to know

- The program keeps lists, notes and passwords in `%APPDATA%\Browser Manager`. Uninstalling does not remove this folder.
- **Settings, Storage, Save a copy** writes lists, notes and encrypted passwords into one file. To go back to it, exit the program, delete `data.db`, `data.db-wal` and `data.db-shm` in `%APPDATA%\Browser Manager` and put the copy there as `data.db`. Keep `passwords.key` and `Local State` in that folder: without them the passwords do not open. Profiles made after the copy are then shown as folders without a profile: remove those before you add new profiles.
- Passwords in the program are encrypted with a key of your Windows account. Folders of Chrome profiles are not: use disk encryption for that, for example BitLocker.
- On another computer Google may ask you to sign in again. Many other sites keep the sign-in.
- The built-in ad blocker is uBlock Origin Lite. It has its own license, GPL-3.0.

## Build

You need Node.js 24 or newer.

```bash
npm ci
npm test
npm run typecheck
npm run exe
```

How to publish a release: [docs/release.md](docs/release.md).

## License

[MIT](LICENSE). Parts of other projects are listed in [NOTICE](NOTICE).

This project is not made, approved or supported by Google. Chrome, Google and their logos are trademarks of Google LLC.
