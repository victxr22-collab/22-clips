Rebuilds `app/digits-net.js`, the small digit reader for score bugs. Not part of the app.

1. Put open sans-serif `.ttf` fonts named `<family>-latin-<weight>-normal.ttf` in `fonts/` (Fontsource packages, converted).
2. `python3 gen.py 1 30000` (also 2, 3, 4) and `python3 gen.py 100 8000`, then `node feat.js` for each seed.
3. Make `gj.bin`: 16x20 glyphs (from `digits.js`) of shapes in gameplay frames without the score bug.
4. `python3 fit.py`. Needs numpy, pillow, fonttools and scikit-learn. Expect about 98.6% on fonts it has never seen.
