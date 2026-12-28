# ApkayA Drama Generator

AI-assisted short-drama production: script rewriting, asset extraction, storyboards, video generation and episode export.

> A modified version of [Huobao Drama](https://github.com/chatfire-AI/huobao-drama) by chatfire-AI, licensed under [CC BY-NC-SA 4.0](LICENSE). Changes: English translation, English defaults and rebranding. **Non-commercial use only** unless the original authors give written permission.

## Features

- Rewrite source text into a formatted screenplay
- Extract characters, scenes and props, then generate reference images
- Break scripts into storyboard shots and generate video for each
- Merge shots with FFmpeg and export the episode, subtitles or a Jianying draft
- Interface in English, Chinese, Japanese and Korean

Providers include OpenAI-compatible APIs, Gemini, Volcano Engine (Seedream, Seedance), MiniMax and Alibaba Bailian Wan.

## Project layout

```
frontend/   Nuxt 3 + Vue 3
backend/    Hono, Drizzle ORM, Mastra agents, SQLite
desktop/    Electron app
data/       Database and generated files
```

## Quick start

Requires Node.js 20 or newer (22 LTS recommended). No database server or FFmpeg install is needed.

```bash
git clone https://github.com/ApkayA-Inc/ApkayA-Drama-Generator.git
cd ApkayA-Drama-Generator
(cd backend && npm install)
(cd frontend && npm install)
```

Run these in two terminals:

```bash
cd backend && npm run dev     # API on http://localhost:5679
cd frontend && npm run dev    # app on http://localhost:3013
```

Then open **Settings** and add your text, image and video providers. You can add each one manually with your own keys. The quick setup option uses [FireMux](https://api.firemux.com), a third-party paid service that is not run by ApkayA.

## Single-server mode

```bash
cd frontend && npm run generate
rm -rf dist && cp -r .output/public dist
cd ../backend && npm start    # http://localhost:5679
```

## Docker

```bash
cp .env.example .env          # set HUOBAO_ACCESS_TOKEN
docker compose up -d --build
```

This builds the image from your own source. To update, run `git pull` and repeat the second command. Data is kept in the `huobao-data` volume.

## Desktop app

No prebuilt installers are published yet. To build one, after the quick start:

```bash
(cd desktop && npm install)
npm run build:frontend
npm run dist                  # macOS
(cd desktop && npm run dist:win)   # Windows
```

Output goes to `desktop/release/`. Builds are unsigned, so macOS and Windows will show a security warning. Releases will appear on the [Releases page](https://github.com/ApkayA-Inc/ApkayA-Drama-Generator/releases).

## Configuration

Everything has a default for local use. Variable names keep the `HUOBAO_` prefix from the original project.

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `5679` | Backend port |
| `SQLITE_PATH` | `data/huobao.sqlite3` | Database file |
| `STORAGE_PATH` | `data/static` | Generated files |
| `HUOBAO_ACCESS_TOKEN` | unset | Passphrase for the app. **Set it on any public server** |
| `PUBLIC_BASE_URL` | unset | Public address, for models that fetch your reference files |
| `FFMPEG_BIN`, `FFPROBE_BIN` | bundled | Custom FFmpeg binaries |

## Development

```bash
cd backend && npm run typecheck && npm test
cd ../frontend && npm run build
```

Some frontend and desktop tests currently fail and need fixing.

## License

[CC BY-NC-SA 4.0](LICENSE). Keep the credit to Huobao Drama, state your changes, and share modified versions under the same license.
