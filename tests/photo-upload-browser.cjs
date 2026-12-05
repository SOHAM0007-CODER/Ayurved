// Uses the same external Playwright/Sharp installation as upload-benchmark.cjs.
const {chromium} = require('playwright');
const sharp = require('sharp');
const assert = require('node:assert/strict');

(async () => {
  const browser = await chromium.launch({headless: true, channel: 'chromium'});
  try {
    const page = await browser.newPage();
    await page.goto(process.env.BENCH_URL || 'http://127.0.0.1:4173');
    const results = await page.evaluate(async () => {
      const {compressPhoto} = await import('/photo-store.mjs');
      const canvas = document.createElement('canvas');canvas.width=24;canvas.height=12;
      canvas.getContext('2d').fillRect(0,0,24,12);
      const source = await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
      const dimensions = async blob => {const bitmap=await createImageBitmap(blob);const result=[blob.type,bitmap.width,bitmap.height];bitmap.close();return result;};
      const normal = await dimensions(await compressPhoto(source));
      const failures = [];
      for(const blob of [new Blob(['bad'],{type:'text/plain'}),new Blob([new Uint8Array(20*1024*1024+1)],{type:'image/jpeg'}),new Blob(['bad'],{type:'image/jpeg'})]) {
        try{await compressPhoto(blob);failures.push('unexpected success');}catch(e){failures.push(e.message);}
      }
      const worker=window.Worker,offscreen=window.OffscreenCanvas;
      let fallback;
      try{window.Worker=undefined;window.OffscreenCanvas=undefined;fallback=await dimensions(await compressPhoto(source));}
      finally{window.Worker=worker;window.OffscreenCanvas=offscreen;}
      window.__revokedURLs=[];
      const revoke=URL.revokeObjectURL.bind(URL);URL.revokeObjectURL=url=>{window.__revokedURLs.push(url);revoke(url);};
      return {normal,fallback,failures};
    });
    assert.deepEqual(results.normal,['image/webp',24,12]);
    assert.deepEqual(results.fallback,['image/webp',24,12]);
    assert.match(results.failures[0],/Choose a JPEG/);
    assert.match(results.failures[1],/smaller than 20 MB/);
    assert.match(results.failures[2],/decode/);
    await page.locator('[data-role="doctor"]').click();
    await page.locator('[data-action="panel"][data-id="site"]').click();
    await page.getByText('Add a photo · Optimised local upload',{exact:true}).click();
    const input=page.locator('#photo-upload-form input[type="file"]');
    const image=await sharp({create:{width:24,height:12,channels:3,background:'#245139'}}).jpeg().toBuffer();
    const select=()=>input.setInputFiles({name:'preview.jpg',mimeType:'image/jpeg',buffer:image});
    await select();await page.locator('#upload-preview').waitFor({state:'visible'});
    const first=await page.locator('#upload-preview').getAttribute('src');
    await select();await page.locator('#upload-preview').waitFor({state:'visible'});
    const second=await page.locator('#upload-preview').getAttribute('src');
    assert.notEqual(first,second);
    assert.ok(await page.evaluate(url=>window.__revokedURLs.includes(url),first));
    await input.setInputFiles({name:'corrupt.jpg',mimeType:'image/jpeg',buffer:Buffer.from('not a jpeg')});
    await page.locator('#photo-upload-form input[name="title"]').fill('Corrupt image test');
    await page.locator('#photo-upload-form button[type="submit"]').click();
    await page.waitForFunction(()=>document.querySelector('#upload-progress').textContent.includes('Could not decode'));
    assert.equal(await input.isEnabled(),true);
    assert.equal(await page.locator('#photo-upload-form button[type="submit"]').isEnabled(),true);
    await select();await page.locator('#upload-preview').waitFor({state:'visible'});
    const last=await page.locator('#upload-preview').getAttribute('src');
    await page.locator('[data-action="panel"][data-id="records"]').click();
    assert.ok(await page.evaluate(url=>window.__revokedURLs.includes(url),last));
    console.log(JSON.stringify({passed:true,checks:['Worker compression','MIME/size validation','Corrupt JPEG rejection','DOM canvas fallback','Preview replacement revokes old URL','Failed upload re-enables controls','Navigation revokes preview URL'],results},null,2));
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
