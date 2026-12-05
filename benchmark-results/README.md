# Doctor/Admin image upload benchmark — 5 December 2026

Real Playwright headless Chromium 159.0.8154.6, Windows, AMD Ryzen 5 5600H. No CPU throttling. Three fresh browser contexts per role, six runs per version. Identical deterministic 4000×3000 RGB noise JPEG: **7,458,516 bytes (7.113 MiB)**, JPEG quality 79, seed 123456789. Temporary JPEGs were removed in `finally` after every benchmark invocation. The dev server runs at http://127.0.0.1:4173.

The demo uses a role switch, not authentication. Playwright selects Doctor/Admin → Site controls → Add a photo, fills the title, selects the doctor portrait target, sets the file input and immediately clicks Prepare & save. This application saves locally in IndexedDB; there is no network upload endpoint. Each run reads the actual saved blob, decodes it to verify dimensions and MIME, and reloads the page to verify the saved doctor portrait.

| Measurement | Before | After |
| --- | --- | --- |
| Total completion, median | 358.3 ms | 466.7 ms |
| Total completion, range | 350.1–391.6 ms | 441.8–533.1 ms |
| Object-URL preview assigned | No preview | 6.1–10.7 ms |
| Decoded preview ready for display | No preview | 108.5–116.9 ms |
| Main-thread Long Task duration per run | 51–81 ms | 0 ms |
| Total Blocking Time per run | 1–31 ms | 0 ms |
| Largest frame interval during preparation | 74.9 ms | 8.8 ms |
| Stored blob | 447,284 bytes / 436.8 KiB | 179,034 bytes / 174.8 KiB |
| Stored dimensions | 1280×960 | 1019×764 |
| Stored MIME | image/webp | image/webp |
| Encoding quality | 0.78 | 0.75 |

“Total” starts immediately before Playwright sets the file input and ends two animation frames after the UI reports the committed IndexedDB save. It includes automated submit interaction and UI rendering. `savedMs` excludes those final frames; `submitToSavedMs` excludes file selection/click overhead. Preview timing waits for image decoding and two animation frames, a rendering opportunity rather than a hardware display timestamp. Headless timings are specific to this machine and do not establish a mobile performance guarantee.

Long Tasks are observed with PerformanceObserver (tasks of at least 50 ms). Total Blocking Time sums `max(task.duration - 50, 0)`, a separate measurement from total Long Task duration. Frame intervals come from requestAnimationFrame while preparation is in progress. These observe the whole main thread during the interval, not only compression code. The final runs observed exactly one compression worker each, no page exceptions and no Long Tasks. Optional CDP tracing identified a residual first-preview PrePaint stall; explicitly decoding the object-URL image before showing it removed that stall in the final runs.

The baseline exceeded the size budget. The final implementation moves decode/resize/WebP encoding into a dedicated module worker and adds an immediately assigned object-URL preview, shown after asynchronous decode. WebP 0.75 alone was still too large for random noise, so an additional resize pass enforces **300,000 bytes** while preserving quality and aspect ratio. This costs about 108 ms in median total completion, but removes observed Long Tasks and cuts saved size by about 60%. All final runs meet both requested limits. Normal photos can retain the 1280 px maximum edge; the worst-case noise image needs smaller dimensions.

Raw measurements: [before.json](before.json), [after.json](after.json). Intermediate tuning runs are excluded from these final comparison samples.

Validation: `npm run check`, `npm test` (22 passed), `git diff --check`, six final benchmark runs including reload checks, and `tests/photo-upload-browser.cjs` (worker output, bad MIME/oversize/corrupt input, DOM-canvas fallback, URL replacement/navigation cleanup, and recovery of controls after failure).

## Reproduce in PowerShell

Runtime application dependencies remain unchanged. Install benchmark tools separately, start the server in another terminal with `npm run dev`, then:

```powershell
$benchTools = Join-Path $env:TEMP 'ayurved-upload-benchmark-tools'
npm install --prefix $benchTools playwright sharp --no-audit --no-fund
& "$benchTools\node_modules\.bin\playwright.cmd" install chromium
$env:NODE_PATH = Join-Path $benchTools 'node_modules'
node tests/upload-benchmark.cjs benchmark-results/recheck.json
node tests/photo-upload-browser.cjs
```

The harness always deletes its temporary image, including on failure. `BENCH_URL` overrides the local URL, `BENCH_RUNS` overrides the default three runs per role, and optional `BENCH_TRACE` writes a Chrome trace (last run) for diagnosis. Keep tracing off for comparison timing. Reproducing baseline numbers requires the pre-optimization source; `before.json` preserves the measured baseline from this workspace before edits.
