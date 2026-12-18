<p align="center"><img src="22-clips-logo.png" width="120" alt="22-clips logo"></p>
<h1 align="center">22-clips</h1>
<p align="center"><b>A free video editor for YouTubers.</b><br>Cut your videos, add captions, and turn long videos into Shorts automatically.<br>No subscription, no account, no watermark. Your videos never leave your computer.</p>

<p align="center"><a href="../../releases/latest"><b>⬇ Download for Windows</b></a></p>

![The 22-clips editor](docs/editor.png)

## What it does
- **Edit:** import videos, photos and music. Split (press **S**), trim, reorder, delete, undo.
- **Text and music:** titles, background music, fades, volume per clip.
- **Captions:** bold word-by-word captions like the big Shorts channels use, made automatically from your voice. You can also download a `.srt` subtitle file for YouTube Studio.
- **✨ Auto Clips:** give it a long video and it finds the best moments, then turns them into vertical Shorts with captions. The crop follows your face. Export them one at a time or all at once.
- **Any format:** YouTube 16:9, Shorts/TikTok/Reels 9:16, or square 1:1, exported at 1080p.

![Auto Clips finds the best moments in a long video](docs/auto-clips.png)

## How to install (Windows)
1. Go to **[Releases](../../releases/latest)** and download `22-clips-Setup-1.0.0.exe`.
   If your browser blocks it, press **Ctrl + J** and choose **Keep**.
2. Double-click it. If Windows says **"Windows protected your PC"**, click **More info**, then **Run anyway**.
   This happens because the app isn't code-signed (that costs money), not because anything is wrong.
3. Click **Next**, then **Install**. 22-clips appears on your desktop and in the Start menu.

Your exported videos go to **Downloads\22-clips**.
The first time you use captions or Auto Clips, it downloads the free AI models (needs internet once).

## Quick start
1. Click **Import media** and choose your recording.
2. Move the red playhead to a mistake and press **S** to split. Click the bad part and press **Delete**.
3. Click **💬 Captions** for automatic captions, or **✨ Auto Clips** to make Shorts.
4. Click **Export video**.

---

### For developers
| Path | What it is |
| --- | --- |
| `app/index.html` | The whole editor (HTML/CSS/JS, no dependencies). Also works opened directly in Chrome or Edge. |
| `main.js` | Desktop window (Electron): exports folder, close warning, menu |
| `build/` | Logo (`logo.svg`), icons, Windows installer script (`installer.nsi`) |
| `build.sh` | Builds `dist/22-clips-Setup-<version>.exe` (needs NSIS: `apt install nsis`) |

```bash
npm install
npm start      # run the desktop app
./build.sh     # build the Windows installer
```
Speech-to-text uses [Whisper](https://github.com/openai/whisper) through [transformers.js](https://github.com/huggingface/transformers.js); face tracking uses [MediaPipe](https://ai.google.dev/edge/mediapipe). Both run locally on your computer.
