<p align="center">
  <img src="assets/build/icon.png" width="96" alt="Setsuna Desktop logo">
</p>

<h1 align="center">Setsuna Desktop</h1>

<p align="center">
  An open-source AI coding assistant for macOS and Windows.
</p>

<p align="center">
  English · <a href="README.zh-CN.md">简体中文</a>
</p>

<p align="center">
  <a href="https://github.com/Setsuna-Agent/setsuna-desktop/releases/latest">Download</a>
  · <a href="docs/README.md">Documentation</a>
  · <a href="CONTRIBUTING.md">Contributing</a>
  · <a href="https://github.com/Setsuna-Agent/setsuna-desktop/issues">Feedback</a>
</p>

<p align="center">
  <a href="https://github.com/Setsuna-Agent/setsuna-desktop/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/Setsuna-Agent/setsuna-desktop?display_name=tag&amp;sort=semver"></a>
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-black.svg"></a>
  <img alt="Supported platforms" src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows-black.svg">
</p>

<p align="center">
  <a href="assets/readme/setsuna-home.png"><img src="assets/readme/setsuna-home.png" alt="Start a new task in Setsuna Desktop" width="960"></a>
</p>

## Product tour

### Coding workspace

<p align="center">
  <a href="assets/readme/chat-review.png"><img src="assets/readme/chat-review.png" alt="Setsuna Desktop conversation, code review, and integrated terminal" width="960"></a>
</p>

### AI design

Create editable designs with AI, then select layers on the canvas to refine their layout and styling. Reuse components and variables, preview interactions, and export selected layers as HTML, SVG, or PNG.

<p align="center">
  <a href="assets/readme/design-canvas.webp"><img src="assets/readme/design-canvas.webp" alt="Setsuna Desktop design canvas with AI chat, a selected dashboard frame, and the properties panel" width="960"></a>
</p>

### Pull requests

<p align="center">
  <a href="assets/readme/pull-requests.png"><img src="assets/readme/pull-requests.png" alt="Browse pull requests and review code changes" width="960"></a>
</p>

### Automations

<p align="center">
  <a href="assets/readme/automations.png"><img src="assets/readme/automations.png" alt="Create scheduled tasks in Setsuna Desktop" width="960"></a>
</p>

### Plugins

<p align="center">
  <a href="assets/readme/plugins.png"><img src="assets/readme/plugins.png" alt="Discover and manage plugins" width="960"></a>
</p>

### Built-in App Builder

<p align="center">
  <a href="assets/readme/app-builder.png"><img src="assets/readme/app-builder.png" alt="Create a built-in app from a template or an idea" width="960"></a>
</p>

## Download

Download the latest version from [GitHub Releases](https://github.com/Setsuna-Agent/setsuna-desktop/releases/latest).

| Platform | Installer |
| --- | --- |
| macOS Apple Silicon | DMG |
| macOS Intel | DMG |
| Windows x64 | EXE |

Starting with **v0.4.0**, the macOS app is code-signed and notarized by Apple. To install, open the DMG and drag Setsuna Desktop into Applications.

If you're upgrading from v0.3.x or earlier on macOS, quit the app and install the new version using the DMG. After this one-time step, you can download future updates in the app and click **Restart to install**.

For a walkthrough of **Settings → Model providers**, choosing a local project, and verifying an answer against a file, see the [first project conversation guide (简体中文)](docs/first-conversation.md).

## Run from source

Requires Git, Node.js `>=22.19.0`, and pnpm `7.33.7`. macOS development requires macOS 14+ and Xcode Command Line Tools for the native desktop control helper. On Windows, also install Rust and the C++ build tools. [macOS setup](docs/development/README.md#macos) · [Windows setup](docs/development/README.md#windows-x64)

Before installing dependencies, check that `pnpm --version` prints `7.33.7` from the checkout. If pnpm is missing, run `corepack enable pnpm` when Corepack is available, or install pnpm with `npm install --global pnpm@7.33.7`.

```bash
git clone https://github.com/Setsuna-Agent/setsuna-desktop.git
cd setsuna-desktop
pnpm install
pnpm dev
```

See the [development guide](docs/development/README.md) for testing, building, and troubleshooting.

## Contributing

Report bugs or suggest features in [Issues](https://github.com/Setsuna-Agent/setsuna-desktop/issues). For code contributions, see [CONTRIBUTING.md](CONTRIBUTING.md); for security reports, see [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
