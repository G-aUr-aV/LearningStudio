# Learning Studio

[![CI](https://github.com/G-aUr-aV/LearningStudio/actions/workflows/ci.yml/badge.svg)](https://github.com/G-aUr-aV/LearningStudio/actions/workflows/ci.yml)

A single-user learning workspace for researching questions, creating interactive guides, practicing, taking notes, and importing or exporting portable guide packages. Includes Daylight, Nightfall and Parchment themes.

## Run locally

Requires Node.js 24+, Python 3, Poppler and Tesseract with English OCR data. AI features use a dedicated Codex CLI connection; the current adapter targets CLI 0.163.0. Saved guides work without an AI connection.

```sh
npm ci --ignore-scripts
npm run build
npm start
```

Open http://localhost:4325. The server binds to loopback. Use Settings to connect your own account. Credentials belong under your private configuration directory; library data belongs under your private data directory, outside this repository. For remote access configure an exact HTTPS origin and complete the application's passphrase enrollment.

```sh
npm run check
npm test
```

See [architecture](docs/architecture.md), [connection setup](docs/connection-setup.md), [package format](docs/package-format.md), and [credits](docs/credits.md). The MIT license covers the application; third-party assets retain their notices.
