<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="design/logo-kit/lockups/horizontal-night.svg">
    <img alt="Kinshoko" src="design/logo-kit/lockups/horizontal-day.svg" width="320">
  </picture>
</p>

<p align="center">
  Your forbidden library: hoard every reference, find any of them.
</p>

<p align="center">
  <a href="https://github.com/Yukk1No/kinshoko/releases"><img alt="Latest release" src="https://img.shields.io/github/v/release/Yukk1No/kinshoko?label=release"></a>
  <a href="LICENSE"><img alt="License: GPL-3.0-or-later" src="https://img.shields.io/badge/license-GPL--3.0--or--later-blue"></a>
  <img alt="Platform: Windows 10/11 x64" src="https://img.shields.io/badge/platform-Windows%2010%2F11%20x64-lightgrey">
</p>

<p align="center">
  <b>English</b> · <a href="docs/readme/README.zh-CN.md">简体中文</a>
</p>

---

Kinshoko is a reference library for illustrators: images are tagged as you save them, a search finds what you want to draw, and what you find pins next to your canvas.

Kinshoko is built mainly by AI coding agents under the maintainer's direction; see [How Kinshoko is built](CONTRIBUTING.md#how-kinshoko-is-built).

> [!NOTE]
> Kinshoko runs on Windows 10/11 x64. The interface is available in Simplified Chinese and English. Automatic tags are named in Simplified Chinese only for now: the English interface shows them in Chinese, and you search for them by their Chinese names.

## Tagged for you, found in seconds

Hair color, outfit, pose and more are tagged automatically. Search for pink hair, umbrella and squatting, and the matches come up out of thousands of images; pink hair also brings in close matches such as purple hair. Fix any tag whenever you like.

<p align="center"><img alt="Searching for two tags, witch hat and cat, in the Chinese interface" src="docs/readme/search.zh-CN.jpg" width="800"></p>
<p align="center"><sub>Searching for 女巫帽 (witch hat) and 猫 (cat). Artwork in this and the next screenshot: David Revoy, <a href="https://www.peppercarrot.com">Pepper&amp;Carrot</a>, <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>.</sub></p>

## Or start from a color

When you remember the color but not the tag, pick one color or several, and the wall keeps only the images that have them. While viewing an image, pick a color off it with the eyedropper and find others that share it.

<p align="center"><img alt="Images found by color" src="docs/readme/color.en.jpg" width="800"></p>

## Pinned next to your canvas

Pin a whole image, part of one, or anything on screen above your painting app. Flip, rotate, fade it, or tuck it against the screen edge.

Pins are the original: select part of an image in Kinshoko and you get it at full resolution, sharp when you zoom in, with colors the eyedropper reads exactly.

<p align="center"><img alt="A photo of a Switch pinned next to the canvas as a reference" src="docs/readme/pin.jpg" width="800"></p>
<p align="center"><sub>Switch photo in the pin: Evan-Amos, public domain, via <a href="https://commons.wikimedia.org/wiki/File:Nintendo-Switch-wJoyCons-BlRd-Standing-FL.jpg">Wikimedia Commons</a>.</sub></p>

## Also

- **Save in a moment**: drag in, paste, take a screenshot, or import a folder.
- **Image formats**: JPEG, PNG, WebP and GIF; animated images show their first frame only. PSD and AVIF can't be imported yet, so export them as PNG or JPEG first.
- **Smart folders**: save a search as a folder; new images that match show up in it on their own.
- **Reference groups**: one desk of pins per piece. Switch and the whole desk changes; your edits are kept as you go.
- **Safe mode**: on by default. It hides images rated sensitive or adult; images that have no rating yet show as usual.
- **pixiv subscriptions**: new works from the artists you choose, your bookmarks and the rankings are saved into your library. This is optional and uses an unofficial interface; read [the account risk](#what-connects-to-the-network) first.
- **All local**: no account, works offline, never changes your originals.
- **Move over from Eagle**: tags, folders and smart folders come along.

Planned directions, such as image similarity search, semantic search and multi-device sync, are listed in the [roadmap](docs/discovery/roadmap.md) (in Chinese).

## Install

1. Download `Kinshoko_<version>_x64-setup.exe` from [Releases](https://github.com/Yukk1No/kinshoko/releases).
2. Run it. The installer installs for the current user only and does not need administrator rights. It installs the Microsoft Edge WebView2 runtime if missing (Windows 11 already includes it).
3. Windows SmartScreen may say "Windows protected your PC" because the installer is not code-signed yet. If you downloaded it from this repository's Releases page, choose **More info → Run anyway**.

Kinshoko checks for updates from GitHub Releases and verifies each update's signature before installing it. Uninstalling never deletes your libraries.

The tagging model is not bundled. Kinshoko downloads it from Hugging Face the first time automatic tagging runs, and shows the download size first.

## Privacy

Saving, tagging, searching, pinning, reference groups and thumbnails all happen on your own computer and need no network. Your images and tags stay in the library folders you choose. Moving over from Eagle reads the Eagle library files on your computer; to find those libraries, Kinshoko also asks Eagle if it is running on the same computer, over the local address (127.0.0.1) only, so nothing leaves your machine.

Kinshoko has no telemetry, usage statistics or crash reporting, and no account or server of its own. The images, tags and file names in your libraries, and how you use Kinshoko, are never sent anywhere.

### What connects to the network

Only the following connect to the network. Each talks only to the place named, never through a server of ours.

- **Update check**: every time Kinshoko opens, it reads a public version file from GitHub Releases to see whether a newer version exists. The request carries only the update component's own name and version, nothing about your libraries, accounts or computer. When an update is available, it downloads only after you click **Install and restart**, and its signature is verified before installing. There is currently no switch to turn the automatic check off.
- **Tagging model download**: the model is not bundled. The first time automatic tagging runs, Kinshoko shows the download size, downloads from Hugging Face only after you click, and keeps the model on your computer. On a computer without internet, **Import model package…** installs it from a file.
- **pixiv subscriptions and browsing**: Kinshoko does not connect to pixiv until you log in. You log in in a separate window showing pixiv's own login page, so your account name and password go straight to pixiv; Kinshoko only keeps the login credential pixiv sends back. Once you are logged in, Kinshoko uses that credential to read works and artists from pixiv, show and download images, and check your subscriptions for new works on a schedule, saving them into your library. Bookmarks and follows are sent to pixiv only when you click them yourself. Turning off **Subscriptions** in **Settings → Subscriptions** stops all pixiv connections. This uses the interface of pixiv's mobile app, not an official public pixiv API, so the account may be warned or suspended; a spare account is recommended.
- **WebView2 install**: if the Microsoft Edge WebView2 runtime is missing, the installer downloads it from Microsoft.

### Where your data lives and how to delete it

- **Images and tags**: in the library folders you choose. Uninstalling Kinshoko never deletes them.
- **Settings, capture history, the color index, tagging models and run logs**: in the `data` folder inside the install folder. The uninstaller asks whether to delete it too, and keeps it by default.
- **pixiv login**: the credential pixiv sends back (a refresh token), with your account name and avatar address, is stored in `data\subscriptions\pixiv-account.json`. The refresh token is encrypted with Windows DPAPI and bound to this computer and the current Windows user; another Windows user, or a computer without this machine identity and your Windows user keys, cannot decrypt it, and Kinshoko will ask you to log in again. If the first migration cannot write the encrypted file, the original plaintext file is kept so the login is not lost, and migration is retried on the next start. The account name and avatar address stay readable. The login window's cookies are in `data\subscriptions\pixiv-webview`. These stay on this computer and are left out of settings backups. **Sign out** in **Settings → Subscriptions** deletes the login and cookies; uninstalling Kinshoko also deletes them, even when you choose to keep other data.
- **Images cached while browsing pixiv**: in `data\subscriptions\browse-images`. Signing out does not clear them; to remove them, quit Kinshoko from the tray and delete that folder.

The diagnostics in **Settings → Diagnostics** list only system, GPU, WebView2 and display information, never file names, paths or images, so you can paste them into an issue. **Save to file…** bundles them with the last 7 days of the run log into a zip. The run log records errors, warnings and the timing of captures, pins, tagging and windows, never file names, paths, tag text or images. It stays on your machine, keeps at most 7 days or 20 MB, and is on by default only in test builds. Neither is ever uploaded automatically; whether to send them is up to you.

## Feedback

Feedback from illustrators is the most useful contribution right now. [Open an issue](https://github.com/Yukk1No/kinshoko/issues/new/choose) using one of the templates:

- **UX feedback**: anything awkward, hard to find, or that interrupts your drawing.
- **Tag error**: an automatic tag or content rating that is clearly wrong.
- **Compatibility result**: how pinning behaves with your tablet, display and painting app.

Writing in Chinese or English is fine. To report a security issue, see [SECURITY.md](.github/SECURITY.md).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for the development setup, project layout and how to propose changes. Domain terms are defined in [GLOSSARY.md](GLOSSARY.md), and the major decisions are recorded in [docs/adr/](docs/adr/).

## License

Kinshoko is free software, licensed under the [GNU General Public License v3.0 or later](LICENSE).

As an additional permission under GPLv3 section 7, Kinshoko may be linked and distributed with ONNX Runtime and Microsoft DirectML, which the tagging subprocess ships alongside the app. See [LICENSE-EXCEPTION](LICENSE-EXCEPTION).

Bundled third-party material keeps its own license:

- The Inter and Source Han Sans SC fonts in [`public/fonts/`](public/fonts/) and their [tray menu subsets](crates/tray-menu/assets/) are under the SIL Open Font License 1.1.
- The Fluid Functionalism code in [`src/ui/vendor/fluid/`](src/ui/vendor/fluid/) is under the MIT License; see its [`LICENSE`](src/ui/vendor/fluid/LICENSE).
- Icons by [Kubai Icons](https://icons.kubai.design/) ([kubai087/kubai-icons](https://github.com/kubai087/kubai-icons)), used through the `kubai-icons-react` package, are under the MIT License, Copyright (c) 2026 Kubai087 and the Kubai Icons contributors; see its [`LICENSING.md`](https://github.com/kubai087/kubai-icons/blob/main/LICENSING.md).
- The agent skills in [`.claude/skills/`](.claude/skills/) are under the MIT License; see [`LICENSE-mattpocock-skills`](.claude/skills/LICENSE-mattpocock-skills). The `board` skill (in `.claude/skills/board/` and `.agents/skills/board/`) is from Vercel under the Apache License 2.0; see [`LICENSE-vercel-board`](.agents/skills/LICENSE-vercel-board).
- The artwork shown in [`search.zh-CN.jpg`](docs/readme/search.zh-CN.jpg), [`color.zh-CN.jpg`](docs/readme/color.zh-CN.jpg) and [`color.en.jpg`](docs/readme/color.en.jpg) is by David Revoy, from [Pepper&Carrot](https://www.peppercarrot.com), under the [Creative Commons Attribution 4.0](https://creativecommons.org/licenses/by/4.0/) license; it is shown scaled down and cropped by the app's layout.
- The tagging models are not distributed with Kinshoko. They are downloaded at runtime and remain under the licenses stated on their model cards.
