// Run with NODE_PATH pointing to a directory containing playwright and sharp.
// Example: node tests/upload-benchmark.cjs benchmark-results/before.json
const {chromium} = require('playwright');
const sharp = require('sharp');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');

async function makeFixture(file) {
  const pixels = Buffer.alloc(4000 * 3000 * 3);
  let seed = 123456789;
  for (let i = 0; i < pixels.length; i++) {
    seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
    pixels[i] = seed & 255;
  }
  let result, quality;
  for (quality = 70; quality <= 100; quality++) {
    result = await sharp(pixels, {raw: {width: 4000, height: 3000, channels: 3}}).jpeg({quality}).toBuffer();
    if (result.length >= 7 * 1024 * 1024) break;
  }
  await fs.writeFile(file, result);
  return {bytes: result.length, mib: result.length / 1024 ** 2, width: 4000, height: 3000, mime: 'image/jpeg', quality, noiseSeed: 123456789};
}

async function measure(browser, file, role, run) {
  const context = await browser.newContext({viewport: {width: 1440, height: 1000}, reducedMotion: 'reduce'});
  const page = await context.newPage();
  const errors = [];
  let compressionWorkers = 0;
  page.on('worker', worker => { if (worker.url().endsWith('/photo-worker.mjs')) compressionWorkers++; });
  page.on('pageerror', e => errors.push(e.message));
  // Keep unrelated third-party map traffic out of the local benchmark.
  await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
  try {
    await page.goto(process.env.BENCH_URL || 'http://127.0.0.1:4173', {waitUntil: 'networkidle'});
    await page.locator(`[data-role="${role}"]`).click();
    await page.locator('[data-action="panel"][data-id="site"]').click();
    await page.getByText('Add a photo · Optimised local upload', {exact: true}).click();
    await page.locator('#photo-upload-form input[name="title"]').fill(`Benchmark ${role} ${run}`);
    await page.locator('#photo-upload-form select[name="target"]').selectOption('doctor');
    await page.locator('#photo-upload-form input[type="file"]').scrollIntoViewIfNeeded();
    const cdp = process.env.BENCH_TRACE ? await context.newCDPSession(page) : null;
    const trace = [];
    if (cdp) {
      cdp.on('Tracing.dataCollected', data => trace.push(...data.value));
      await cdp.send('Tracing.start', {categories: 'devtools.timeline,disabled-by-default-devtools.timeline,v8.execute', transferMode: 'ReportEvents'});
    }
    await page.evaluate(async () => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const b = window.__uploadBench = {start: performance.now(), longTasks: [], frames: [], submitted: null, compressionEnd: null, saved: null, preview: null, previewAssigned: null};
      b.observer = new PerformanceObserver(list => b.longTasks.push(...list.getEntries().map(e => ({start: e.startTime, duration: e.duration}))));
      b.observer.observe({type: 'longtask'});
      let last = performance.now();
      function frame(now) { b.frames.push({start: last, end: now, gap: now - last}); last = now; if (!b.done) requestAnimationFrame(frame); }
      requestAnimationFrame(frame);
      document.addEventListener('submit', e => { if (e.target.id === 'photo-upload-form') b.submitted = performance.now(); }, true);
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function(...args) { if (this.name === 'photos') b.compressionEnd = performance.now(); return put.apply(this, args); };
      function observePreview() {
        const preview = document.querySelector('#upload-preview');
        if (preview && !preview.hidden && preview.complete && preview.naturalWidth && !b.previewPending) {
          b.previewPending = true;
          preview.decode().then(() => requestAnimationFrame(() => requestAnimationFrame(() => { b.preview = performance.now(); })));
        }
      }
      document.addEventListener('load', e => { if (e.target.id === 'upload-preview') observePreview(); }, true);
      b.mutations = new MutationObserver(() => {
        const preview = document.querySelector('#upload-preview');
        if (preview?.getAttribute('src')?.startsWith('blob:') && !b.previewAssigned) b.previewAssigned = performance.now();
        observePreview();
        if (/^(Saved in this browser|Photo saved;)/.test(document.querySelector('#upload-progress')?.textContent || '') && !b.saved) {
          b.saved = performance.now();
          requestAnimationFrame(() => requestAnimationFrame(() => { b.done = performance.now(); }));
        }
      });
      b.mutations.observe(document.querySelector('#workspace-content'), {subtree: true, childList: true, characterData: true, attributes: true});
    });
    const nodeStart = performance.now();
    await page.locator('#photo-upload-form input[type="file"]').setInputFiles(file);
    await page.locator('#photo-upload-form button[type="submit"]').click();
    await page.waitForFunction(() => window.__uploadBench.done, {timeout: 20000});
    const automationElapsedMs = performance.now() - nodeStart;
    // Give PerformanceObserver its final delivery, outside the measured interval.
    await page.waitForTimeout(100);
    if (cdp) {
      const done = new Promise(resolve => cdp.once('Tracing.tracingComplete', resolve));
      await cdp.send('Tracing.end'); await done;
      await fs.writeFile(process.env.BENCH_TRACE, JSON.stringify({traceEvents: trace}));
    }
    const metrics = await page.evaluate(async () => {
      const b = window.__uploadBench;
      b.observer.disconnect(); b.mutations.disconnect();
      const tasks = b.longTasks.filter(t => t.start >= b.start && t.start < b.done);
      const compressionTasks = tasks.filter(t => t.start < b.compressionEnd && t.start + t.duration > b.submitted);
      const frames = b.frames.filter(f => f.end >= b.submitted && f.start <= b.compressionEnd);
      const state = JSON.parse(localStorage.getItem('swasthyam-demo-v2'));
      const photo = state.photos.find(p => p.local);
      const {photoBlob} = await import('/photo-store.mjs');
      const blob = await photoBlob(photo.id);
      const bitmap = await createImageBitmap(blob);
      const result = {
        totalMs: b.done - b.start, savedMs: b.saved - b.start,
        previewAssignedMs: b.previewAssigned ? b.previewAssigned - b.start : null,
        previewRenderedMs: b.preview ? b.preview - b.start : null,
        submitToSavedMs: b.saved - b.submitted, compressionMs: b.compressionEnd - b.submitted,
        longTaskCount: tasks.length, longTaskTotalMs: tasks.reduce((sum, t) => sum + t.duration, 0),
        totalBlockingMs: tasks.reduce((sum, t) => sum + Math.max(0, t.duration - 50), 0),
        compressionLongTaskTotalMs: compressionTasks.reduce((sum, t) => sum + t.duration, 0),
        longestTaskMs: Math.max(0, ...tasks.map(t => t.duration)),
        longTasks: tasks.map(t => ({startMs: t.start - b.start, durationMs: t.duration})),
        maxCompressionFrameGapMs: Math.max(0, ...frames.map(f => f.gap)),
        bytes: blob.size, kb: blob.size / 1024, width: bitmap.width, height: bitmap.height, mime: blob.type,
        doctorPortraitSaved: state.doctor.photo === photo.id,
        status: document.querySelector('#upload-progress').textContent
      };
      bitmap.close(); return result;
    });
    assert.equal(metrics.doctorPortraitSaved, true);
    assert.equal(metrics.mime, 'image/webp');
    assert.ok(metrics.width <= 1280 && metrics.width > 0);
    assert.ok(Math.abs(metrics.width / metrics.height - 4 / 3) < .01);
    assert.deepEqual(errors, []);
    // Confirm the persisted Blob survives a new document.
    await page.reload({waitUntil: 'networkidle'});
    await page.waitForFunction(width => document.querySelector('.front-portrait img')?.src.startsWith('blob:') && document.querySelector('.front-portrait img').naturalWidth === width, metrics.width);
    return {role, run, ...metrics, compressionWorkers, automationElapsedMs, reloadVerified: true, errors};
  } finally { await context.close(); }
}

(async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'ayurved-upload-'));
  const file = path.join(temp, 'noise-7mb.jpg');
  let browser;
  const report = {date: new Date().toISOString(), platform: `${os.platform()} ${os.release()}`, cpu: os.cpus()[0].model, headless: true, cpuThrottling: false, units: 'KB = 1024 bytes; MB fixture target = 7 MiB', runs: []};
  try {
    report.fixture = await makeFixture(file);
    console.log('Fixture', JSON.stringify(report.fixture));
    browser = await chromium.launch({headless: true, channel: 'chromium'});
    report.browser = browser.version();
    for (const role of ['doctor', 'admin']) for (let run = 1; run <= Number(process.env.BENCH_RUNS || 3); run++) {
      const result = await measure(browser, file, role, run);
      report.runs.push(result); console.log(JSON.stringify(result));
    }
  } finally {
    await browser?.close();
    await fs.rm(temp, {recursive: true, force: true});
    report.temporaryImageDeleted = true;
    const output = path.resolve(process.argv[2] || 'benchmark-results/upload.json');
    await fs.mkdir(path.dirname(output), {recursive: true});
    await fs.writeFile(output, JSON.stringify(report, null, 2) + '\n');
    console.log('Report:', output);
  }
})().catch(e => {console.error(e); process.exitCode = 1;});
