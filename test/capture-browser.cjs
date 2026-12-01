// Load the packaged extension in Chromium and exercise the real Chrome APIs.
// Only the temporary test copy gets a host grant instead of a toolbar click.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const root = path.resolve(__dirname, '..');
const artifactDir = process.env.CAPTURE_ARTIFACT_DIR;

function capture(coordinator, url, overrides = {}) {
    return coordinator.evaluate(({ url, overrides }) => new Promise((resolve, reject) => {
        window.captureFrames = [];
        chrome.tabs.query({}, tabs => {
            const tab = tabs.find(item => item.url === url);
            window.CaptureAPI.captureToBlobs(tab, Object.assign({
                timeout: 15000, smoothScroll: false, waitForImages: false
            }, overrides), blobs => {
                const reader = new FileReader();
                reader.onload = () => resolve(reader.result);
                reader.readAsDataURL(blobs[0]);
            }, reject);
        });
    }), { url, overrides });
}

async function run() {
    const manifest = JSON.parse(await fs.readFile(path.join(root, 'manifest.json'), 'utf8'));
    const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'capture-extension-test-'));
    const extension = path.join(temp, 'extension');
    await fs.cp(path.join(root, 'dist', `full-web-capture-extension-${manifest.version}`), extension, { recursive: true });
    assert.equal(manifest.host_permissions, undefined, 'release keeps activeTab-only site access');
    await fs.writeFile(path.join(extension, 'manifest.json'), JSON.stringify(Object.assign({}, manifest, {
        host_permissions: ['<all_urls>']
    })));
    await fs.writeFile(path.join(extension, 'runner.html'),
        '<!doctype html><script src="extension-core.js"></script><script src="api.js"></script>');
    const context = await chromium.launchPersistentContext(path.join(temp, 'profile'), {
        headless: true, channel: 'chromium',
        viewport: { width: 1100, height: 800 },
        deviceScaleFactor: Number(process.env.CAPTURE_DPR || 1),
        args: [
            '--force-device-scale-factor=' + Number(process.env.CAPTURE_DPR || 1),
            '--disable-extensions-except=' + extension, '--load-extension=' + extension
        ]
    });
    try {
        const manager = await context.newPage();
        await manager.goto('chrome://extensions/');
        const installed = await manager.evaluate(() => new Promise(resolve =>
            chrome.developerPrivate.getExtensionsInfo({}, resolve)));
        const info = installed.find(item => item.name === manifest.name);
        assert.ok(info, 'packaged extension loads');
        assert.equal(info.state, 'ENABLED');
        const fixture = await fs.readFile(path.join(__dirname, 'fixtures/ai-chat.html'), 'utf8');
        const documentFixture = await fs.readFile(path.join(__dirname, 'fixtures/long-page.html'), 'utf8');
        await context.route(/^https:\/\/(chatgpt\.com|gemini\.google\.com|other-chat\.test|ordinary\.test|admin\.oksp\.in)\//, route => route.fulfill({
            contentType: 'text/html', body: route.request().url().includes('/long-page') ? documentFixture : fixture
        }));
        const coordinator = await context.newPage();
        await coordinator.goto('chrome-extension://' + info.id + '/runner.html');
        assert.equal(await coordinator.evaluate(() => chrome.runtime.getManifest().version), manifest.version);
        await coordinator.evaluate(() => {
            window.captureFrames = [];
            chrome.runtime.onMessage.addListener(request => {
                if (request.msg === 'capture:frame') window.captureFrames.push(request);
            });
        });
        const target = await context.newPage();
        const errors = [];
        target.on('pageerror', error => errors.push(error.message));
        coordinator.on('pageerror', error => errors.push(error.message));

        for (const [layout, hostname] of [
            ['chatgpt', 'chatgpt.com'], ['gemini', 'gemini.google.com'], ['generic', 'other-chat.test'],
            ['copilot', 'admin.oksp.in']
        ]) {
            await target.goto(`https://${hostname}/capture-fixture?layout=${layout}`);
            await target.bringToFront();
            await target.evaluate(() => {
                const scroller = document.querySelector('.chat-scroll');
                scroller.scrollTo({ top: 688, behavior: 'instant' });
                if (document.querySelector('.ai-agent')) window.scrollTo(0, 480);
                return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            });
            const before = await target.evaluate(() => {
                const scroller = document.querySelector('.chat-scroll');
                return {
                    scrollTop: scroller.scrollTop, height: scroller.scrollHeight, width: scroller.clientWidth,
                    documentY: window.scrollY,
                    semanticMains: document.querySelectorAll('main, [role="main"]').length,
                    thoughtHeight: document.querySelector('.thinking-body')?.scrollHeight,
                    styles: ['.chat-scroll', '.sticky-header', '.composer'].map(selector => document.querySelector(selector).getAttribute('style'))
                };
            });
            if (layout === 'copilot') {
                assert.equal(before.semanticMains, 0, 'Copilot has no semantic main region');
                assert.ok(before.thoughtHeight > before.height, 'thought panel scroll content is longer than the conversation');
            }
            const result = await capture(coordinator, target.url(), { waitForImages: layout === 'copilot' });
            const frames = await coordinator.evaluate(() => window.captureFrames);
            assert.ok(frames.length > 1, `${layout}: conversation needs multiple frames, got ${frames.length}`);
            assert.equal(frames[0].totalHeight, before.height, `${layout}: use conversation scroll height`);
            assert.equal(frames[0].totalWidth, before.width, `${layout}: exclude sidebar from output`);
            const restored = await target.evaluate(() => ({
                y: document.querySelector('.chat-scroll').scrollTop,
                documentY: window.scrollY,
                styles: ['.chat-scroll', '.sticky-header', '.composer'].map(selector =>
                    document.querySelector(selector).getAttribute('style'))
            }));
            assert.equal(restored.y, before.scrollTop, `${layout}: restore conversation position`);
            assert.equal(restored.documentY, before.documentY, `${layout}: preserve background document position`);
            assert.deepEqual(restored.styles, before.styles, `${layout}: restore CSS and controls`);
            const pixels = await coordinator.evaluate(({ data, width }) => new Promise(resolve => {
                const image = new Image();
                image.onload = () => {
                    const canvas = document.createElement('canvas');
                    canvas.width = image.width;
                    canvas.height = image.height;
                    const ctx = canvas.getContext('2d');
                    ctx.drawImage(image, 0, 0);
                    const scale = image.width / width;
                    const samples = [];
                    const bands = [];
                    const rows = [];
                    for (let index = 0; index < 6; index += 1) {
                        samples.push(Array.from(ctx.getImageData(8 * scale, (48 + index * 320 + 160) * scale, 1, 1).data));
                    }
                    for (let y = Math.ceil(48 * scale); y < image.height; y += 1) {
                        const rgba = Array.from(ctx.getImageData(8 * scale, y, 1, 1).data);
                        rows.push(rgba);
                        const colour = rgba.join(',');
                        if (!bands.length || bands[bands.length - 1].colour !== colour) bands.push({ colour, rows: 0 });
                        bands[bands.length - 1].rows += 1;
                    }
                    const deferredImage = Array.from(ctx.getImageData(80 * scale, (48 + 180) * scale, 1, 1).data);
                    resolve({ width: image.width, height: image.height, samples, bands, rows, deferredImage });
                };
                image.src = data;
            }), { data: result, width: before.width });
            assert.equal(pixels.width, Math.ceil(before.width * Number(process.env.CAPTURE_DPR || 1)));
            assert.equal(pixels.height, Math.ceil(before.height * Number(process.env.CAPTURE_DPR || 1)));
            assert.deepEqual(pixels.samples, [
                [217, 249, 157, 255], [167, 243, 208, 255], [147, 197, 253, 255],
                [196, 181, 253, 255], [249, 168, 212, 255], [254, 215, 170, 255]
            ], `${layout}: all six messages survive stitching and overlays`);
            if (layout === 'copilot') {
                assert.deepEqual(pixels.deferredImage, [0, 85, 170, 255], 'Copilot deferred image is loaded before capture');
            }
            const pixelRatio = Number(process.env.CAPTURE_DPR || 1);
            if (Number.isInteger(pixelRatio)) {
                assert.deepEqual(pixels.bands, pixels.samples.map(sample => ({
                    colour: sample.join(','), rows: 320 * pixelRatio
                })), `${layout}: no missing, repeated, transparent or covered rows between messages`);
            } else {
                pixels.rows.forEach((rgba, row) => {
                    assert.equal(rgba[3], 255, `${layout}: no transparent row ${row}`);
                    const withinMessage = row % (320 * pixelRatio);
                    // Ignore only the browser's antialiasing at a fractional colour boundary.
                    if (withinMessage > 2 && withinMessage < 320 * pixelRatio - 2) {
                        assert.deepEqual(rgba, pixels.samples[Math.floor(row / (320 * pixelRatio))],
                            `${layout}: correct content at row ${row}`);
                    }
                });
            }
            if (artifactDir) {
                await fs.mkdir(artifactDir, { recursive: true });
                await fs.writeFile(path.join(artifactDir, `${layout}.png`), Buffer.from(result.split(',')[1], 'base64'));
            }
            console.log(`PASS ${layout}: ${frames.length} frames, ${pixels.width} x ${pixels.height}, six colour markers, scroll restored`);
        }

        await coordinator.bringToFront();
        const failedPosition = await target.evaluate(() => document.querySelector('.chat-scroll').scrollTop);
        await assert.rejects(capture(coordinator, target.url(), { retryAttempts: 0 }), /target tab is no longer active/);
        const afterFailure = await target.evaluate(() => ({
            y: document.querySelector('.chat-scroll').scrollTop,
            hiddenControls: document.querySelectorAll('[style*="visibility: hidden"]').length,
            forcedScroll: document.querySelector('.chat-scroll').style.scrollBehavior
        }));
        assert.deepEqual(afterFailure, { y: failedPosition, hiddenControls: 0, forcedScroll: '' });
        console.log('PASS failed capture: original scroll position, CSS and input controls restored');

        await target.goto('https://ordinary.test/long-page');
        await target.bringToFront();
        await target.evaluate(() => window.scrollTo(0, 920));
        const originalDocument = await target.evaluate(() => ({ y: window.scrollY, height: document.scrollingElement.scrollHeight }));
        const documentResult = await capture(coordinator, target.url(), { waitForImages: true });
        const documentFrames = await coordinator.evaluate(() => window.captureFrames);
        assert.equal(documentFrames[0].totalHeight, originalDocument.height, 'ordinary page keeps document height');
        assert.equal(documentFrames[0].totalWidth, 1100, 'ordinary page keeps full viewport width');
        const documentState = await target.evaluate(() => ({
            y: window.scrollY,
            allImagesLoaded: Array.from(document.images).every(image => image.complete && image.currentSrc)
        }));
        assert.deepEqual(documentState, { y: originalDocument.y, allImagesLoaded: true });
        const documentPixels = await coordinator.evaluate(data => new Promise(resolve => {
            const image = new Image();
            image.onload = () => {
                const canvas = document.createElement('canvas');
                canvas.width = image.width;
                canvas.height = image.height;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(image, 0, 0);
                const scale = image.width / 1100;
                const samples = [];
                for (let index = 0; index < 9; index += 1) {
                    samples.push(Array.from(ctx.getImageData(8 * scale, (62 + index * 760 + 380) * scale, 1, 1).data));
                }
                resolve({ width: image.width, height: image.height, samples });
            };
            image.src = data;
        }), documentResult);
        assert.equal(documentPixels.height, Math.ceil(originalDocument.height * Number(process.env.CAPTURE_DPR || 1)));
        assert.deepEqual(documentPixels.samples, [
            [217, 249, 157, 255], [167, 243, 208, 255], [147, 197, 253, 255],
            [196, 181, 253, 255], [249, 168, 212, 255], [254, 215, 170, 255],
            [253, 230, 138, 255], [186, 230, 253, 255], [187, 247, 208, 255]
        ], 'ordinary document: all nine sections captured');
        if (artifactDir) {
            await fs.writeFile(path.join(artifactDir, 'ordinary-page.png'), Buffer.from(documentResult.split(',')[1], 'base64'));
        }
        console.log(`PASS ordinary document: ${documentFrames.length} frames, nine sections and lazy images, scroll restored`);
        assert.deepEqual(errors, [], 'no browser runtime errors');
        const after = await manager.evaluate(() => new Promise(resolve =>
            chrome.developerPrivate.getExtensionsInfo({}, resolve)));
        const checked = after.find(item => item.id === info.id);
        assert.deepEqual(checked.manifestErrors || [], [], 'no manifest errors');
        assert.deepEqual(checked.runtimeErrors || [], [], 'no extension runtime errors');
    } finally {
        await context.close();
        await fs.rm(temp, { recursive: true, force: true });
    }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
