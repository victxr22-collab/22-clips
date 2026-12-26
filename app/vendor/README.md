Used by the phone version's fast export. Loaded only when you export.

- `mediabunny.min.mjs`: [Mediabunny](https://github.com/Vanilagy/mediabunny) 1.66.8 (MPL-2.0), reads and writes video files.
- `aac-encoder.min.mjs`: [@mediabunny/aac-encoder](https://www.npmjs.com/package/@mediabunny/aac-encoder) 1.66.8 (MPL-2.0, contains FFmpeg's AAC encoder, LGPL-2.1), for phones that can't make AAC sound themselves (before iOS 26). Only change: it imports `./mediabunny.min.mjs` instead of `mediabunny`.
