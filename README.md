# 22-clips

My own video editor for YouTube: cut, caption, and turn long videos into Shorts.
It runs on my own computer, works offline, and is free.

## Features
- Import videos, photos and music; split (S), trim, reorder, delete
- Text overlays, background music, fades, per-clip volume, undo/redo
- 16:9, 9:16 (Shorts) and 1:1 formats; export to MP4/WebM at 1080p
- **Captions**: word-by-word animated captions + `.srt` subtitles for YouTube (local Whisper speech-to-text)
- **Auto Clips**: finds the best moments in a long video and turns them into vertical Shorts,
  with captions and auto-reframe that follows the speaker's face (MediaPipe)

## Project layout
| Path | What it is |
| --- | --- |
| `app/index.html` | The whole editor (HTML/CSS/JS, no dependencies) |
| `main.js` | Desktop window (Electron): downloads folder, close warning, menu |
| `build/` | Logo (`logo.svg`), icons, installer script (`installer.nsi`) |
| `build.sh` | Builds the Windows installer into `dist/` |

## Run / build
```bash
npm install
npm start          # run the desktop app
./build.sh         # build dist/22-clips-Setup-<version>.exe (needs NSIS: apt install nsis)
```
You can also just open `app/index.html` in Chrome or Edge.

AI models (Whisper speech-to-text, MediaPipe face detection) download on first use and are cached.
