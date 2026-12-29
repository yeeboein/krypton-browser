# Krypton Browser

A private, encrypted web browser built on Chromium (castLabs Electron), for **Windows** and **Arch Linux**. It has its own profile and settings and shares nothing with any other browser.

## Features

- **Private tabs** next to normal ones: their own Tor connection, DuckDuckGo, nothing written to disk, wiped when the last one closes. `Ctrl+Shift+P`
- **Private mode (with Tor)** restarts the whole browser through Tor. Your internet provider can see that you use Tor, not what you search or visit. Normal browsing uses a direct connection.
- **No browsing or search history.** Chromium's leftover site-visit records are removed at every start.
- **Encrypted vault** for passwords, bookmarks and settings (AES-256-GCM, key protected by Windows DPAPI or your Linux keyring).
- **Blocking** of trackers, ads and known malware sites, HTTPS-only mode, tracking parameters stripped, encrypted DNS (Quad9), strict site isolation, sandboxed pages.
- **Krypton Security Checks** on downloads, run on your own computer.
- **More info** in the shield menu lists every tracker blocked on a page, what it does and how harmful it is.
- **Roblox:** the Play button on roblox.com opens the Roblox app after asking you (Windows, not in private mode).
- **Smooth animations**, which you can switch off in the menu.
- **Hide ads and distracting elements:** click anything on a page and it stays hidden on that site until you bring it back.
- **Memory saver:** idle tabs are put to sleep and reload when you return.
- **Inspect element** (right-click or `F12`).
- **Forget this site**, links copied without tracking, and third-party cookies blocked by default.
- **Chrome extensions**, with Proton Pass installed on first run.
- Tabs and windows, downloads panel, search engine choice, themes, import of bookmarks from other browsers.

## Install on Windows

Needs [Node.js](https://nodejs.org) and Git.

```powershell
powershell -ExecutionPolicy Bypass -File build.ps1
powershell -ExecutionPolicy Bypass -File install-shortcuts.ps1
```

## Install on Arch Linux

Download the ready-made package ([all releases](https://github.com/yeeboein/krypton-browser/releases)):

```bash
curl -LO https://github.com/yeeboein/krypton-browser/releases/download/v1.19.0/krypton-browser-1.19.0-1-x86_64.pkg.tar.zst
sudo pacman -U ./krypton-browser-1.19.0-1-x86_64.pkg.tar.zst
```

Or build it yourself from a copy of this repository:

```bash
sudo pacman -S --needed base-devel git
cd linux
makepkg -si
```

Then run `krypton-browser`. You also need a keyring, or Krypton will refuse to store anything unprotected:

```bash
sudo pacman -S gnome-keyring   # or use KWallet on KDE
sudo pacman -S tor clamav      # optional: private tabs, download virus scans
```

**Linux support is new.** Every change is built and started automatically on Arch in a virtual screen, but it has not been used on a real Arch desktop yet. Please report what breaks.

| | Windows | Arch Linux |
|---|---|---|
| Vault and cookie protection | DPAPI, plus EFS on Pro editions | GNOME Keyring or KWallet |
| Tor | Downloaded in-app, checksum verified | `pacman -S tor` |
| Download virus scan | Windows Defender | ClamAV, if installed |
| Publisher signature check | Yes | No |
| Streaming Mode (protected video) | Yes, needs your own castLabs signing account | No |
| Make default browser | Settings | Settings |

## Honest limits

- Built on Electron, not a from-source Chromium fork, and it does not update itself. Rebuild to get a newer Chromium.
- Tor inside a normal browser hides your IP address, not your browser fingerprint. It is not Tor Browser.
- "Passes the security checks" means no check found a problem, not that a file is proven safe.
- Saved site storage stays on disk so you remain signed in.
- Malware running as your user can read what you can read. Use disk encryption too.

## License

MIT
