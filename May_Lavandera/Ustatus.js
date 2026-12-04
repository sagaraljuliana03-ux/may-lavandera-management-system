/* ============================================================
   UPDATE STATUS (attendant): active orders only
   ============================================================ */

const US_FLOW  = ['Received', 'Washing', 'Drying', 'Ready', 'Claimed'];
const US_BADGE = { Received: 'received', Washing: 'washing', Drying: 'drying', Ready: 'ready', Claimed: 'claimed' };
const US_TIMEOUT_MS = 8000;

let ustatusOrders = [];
let ustatusBusy = false;

/* ---------- helpers ---------- */

function ustatusEsc(v) {
    return String(v ?? '')
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function ustatusWithTimeout(promise, label) {
    return Promise.race([
        Promise.resolve(promise),
        new Promise((_, reject) =>
            setTimeout(() => reject(new Error(label + ' timed out after ' + (US_TIMEOUT_MS / 1000) + 's')), US_TIMEOUT_MS))
    ]);
}

function ustatusMessage(text, isError) {
    const tbody = document.getElementById('ustatus-tbody');
    if (!tbody) return;
    const color = isError ? '#b42318' : '#55607a';
    tbody.innerHTML = `<tr><td colspan="5" style="text-align:center;color:${color};padding:40px;">${ustatusEsc(text)}</td></tr>`;
}

function ustatusToast(msg, type) {
    if (typeof showToast === 'function') showToast(msg, type);
    else console.log('[' + type + ']', msg);
}

/* ---------- data ---------- */

async function ustatusLoadOrders() {
    try {
        const data = await ustatusWithTimeout(api('order_list'), 'order_list');
        ustatusOrders = Array.isArray(data) ? data : (data && Array.isArray(data.orders) ? data.orders : []);
        renderUstatusList();
    } catch (err) {
        console.error('order_list failed:', err);
        ustatusOrders = [];
        ustatusMessage('Could not load orders: ' + err.message, true);
    }
}

/* ---------- render ---------- */

function renderUstatusList() {
    const tbody = document.getElementById('ustatus-tbody');
    if (!tbody) return;

    // a handheld scanner / pasted QR text may include the ML-PICKUP: prefix
    const q = (document.getElementById('ustatus-search')?.value || '').trim().toLowerCase().replace(/^ml-pickup:/, '');

    // Claimed orders are finished, so they are not listed here
    const active = ustatusOrders.filter(o => o.status !== 'Claimed');
    const filtered = !q ? active : active.filter(o =>
        String(o.id ?? '').toLowerCase().includes(q) ||
        String(o.customer_name ?? '').toLowerCase().includes(q)
    );

    if (!filtered.length) {
        ustatusMessage('No active orders.', false);
        return;
    }

    tbody.innerHTML = filtered.map(o => {
        const idx   = US_FLOW.indexOf(o.status);
        const known = idx >= 0;
        const next  = known && idx < US_FLOW.length - 1 ? US_FLOW[idx + 1] : null;
        const prev  = idx > 0 ? US_FLOW[idx - 1] : null;
        const id    = ustatusEsc(o.id);

        const undoBtn = prev
            ? `<button type="button" class="btn-sm" data-action="undo" data-id="${id}" data-status="${prev}">
                   <i class="fas fa-rotate-left"></i> ${prev}</button>`
            : '';

        const nextBtn = next
            ? `<button type="button" class="btn-sm" style="background:#1b1f3b;color:#fff;border-color:#1b1f3b;"
                   data-action="advance" data-id="${id}" data-status="${next}">
                   ${next} <i class="fas fa-arrow-right"></i></button>`
            : '<span style="color:#b42318;">Unknown status</span>';

        return `
            <tr>
                <td>${id}</td>
                <td>${ustatusEsc(o.customer_name)}</td>
                <td>${ustatusEsc(o.service)}</td>
                <td><span class="badge ${US_BADGE[o.status] || ''}">${ustatusEsc(o.status)}</span></td>
                <td><div class="action-cell">${undoBtn}${nextBtn}</div></td>
            </tr>`;
    }).join('');
}

/* ---------- actions ---------- */

async function ustatusChange(endpoint, body, message, toastType) {
    if (ustatusBusy) return;
    ustatusBusy = true;
    document.querySelectorAll('#ustatus-tbody button').forEach(b => b.disabled = true);
    try {
        await ustatusWithTimeout(api(endpoint, { method: 'POST', body }), endpoint);
        ustatusToast(message, toastType);
        const banner = document.getElementById('scan-result');
        if (banner) banner.style.display = 'none';
        await ustatusLoadOrders();
    } catch (err) {
        console.error(endpoint + ' failed:', err);
        ustatusToast(err.message, 'error');
        renderUstatusList();
    } finally {
        ustatusBusy = false;
    }
}

/* ---------- QR scanner ---------- */

let scanStream = null;
let scanTimer = null;
let scanTick = null;

const JSQR_SOURCES = [
    'libs/jsQR.js',                                                   // put a copy here to work offline
    'https://cdnjs.cloudflare.com/ajax/libs/jsQR/1.4.0/jsQR.min.js',
    'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js'
];

/* Loads the QR reader library (only needed where the browser has no built-in one) */
function loadJsQR() {
    if (window.jsQR) return Promise.resolve(true);
    return JSQR_SOURCES.reduce((chain, src) => chain.then(ok => ok ? true : new Promise(resolve => {
        const el = document.createElement('script');
        el.src = src;
        el.onload = () => resolve(!!window.jsQR);
        el.onerror = () => { el.remove(); resolve(false); };
        document.head.appendChild(el);
    })), Promise.resolve(false));
}

function setScanStatus(text, tone) {
    const el = document.getElementById('scan-status');
    if (!el) return;
    const tones = {
        info:  ['#e6f0fb', '#2a5fa8'],
        ok:    ['#e3f5ec', '#1f7a4c'],
        warn:  ['#fdf2df', '#a8600f'],
        error: ['#fbe9e9', '#b83232']
    };
    const [bg, fg] = tones[tone || 'info'];
    el.style.background = bg;
    el.style.color = fg;
    el.textContent = text;
}

function beepAndVibrate() {
    try { if (navigator.vibrate) navigator.vibrate(150); } catch (_) {}
    try {
        const ac = new (window.AudioContext || window.webkitAudioContext)();
        const osc = ac.createOscillator();
        const gain = ac.createGain();
        osc.frequency.value = 880;
        gain.gain.value = 0.15;
        osc.connect(gain); gain.connect(ac.destination);
        osc.start();
        setTimeout(() => { osc.stop(); ac.close(); }, 160);
    } catch (_) {}
}

function stopScanner() {
    if (scanTimer) { clearInterval(scanTimer); scanTimer = null; }
    if (scanTick)  { clearInterval(scanTick);  scanTick = null; }
    if (scanStream) { scanStream.getTracks().forEach(t => t.stop()); scanStream = null; }
    const v = document.getElementById('scan-video');
    if (v) v.srcObject = null;
}

function closeScanner() {
    stopScanner();
    document.getElementById('scan-modal')?.classList.remove('active');
}

async function openScanner() {
    const modal = document.getElementById('scan-modal');
    const video = document.getElementById('scan-video');
    modal.classList.add('active');
    video.style.outline = 'none';

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setScanStatus('Live camera is blocked on this address (needs https or localhost).', 'warn');
        document.getElementById('scan-msg').textContent = 'Tap "Take a photo of the QR instead" below, or open this page as http://localhost/... on the computer.';
        return;
    }

    setScanStatus('Starting camera…', 'info');
    try {
        scanStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
        video.srcObject = scanStream;
        await video.play();
    } catch (err) {
        setScanStatus('Could not open the camera: ' + err.message, 'error');
        return;
    }

    // choose a reader: the browser's own, or jsQR
    let detector = null;
    if ('BarcodeDetector' in window) {
        try { detector = new BarcodeDetector({ formats: ['qr_code'] }); } catch (_) { detector = null; }
    }
    if (!detector) {
        setScanStatus('Loading the QR reader…', 'info');
        const ok = await loadJsQR();
        if (!scanStream) return;                                  // window was closed meanwhile
        if (!ok) {
            setScanStatus('The QR reader could not load (no internet?). Use "Take a photo" or type the code.', 'error');
            return;
        }
    }

    const started = Date.now();
    scanTick = setInterval(() => {
        const secs = Math.floor((Date.now() - started) / 1000);
        setScanStatus(secs < 12
            ? `Scanning… looking for a QR code (${secs}s)`
            : `Still looking (${secs}s). Try more light, less glare, or "Take a photo".`, secs < 12 ? 'info' : 'warn');
    }, 1000);
    setScanStatus('Scanning… looking for a QR code', 'info');

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    let busy = false;

    scanTimer = setInterval(async () => {
        if (busy || video.readyState < 2 || !video.videoWidth) return;
        busy = true;
        let text = null;
        try {
            if (detector) {
                const found = await detector.detect(video);
                if (found.length) text = found[0].rawValue;
            } else {
                const scale = Math.min(1, 720 / Math.max(video.videoWidth, video.videoHeight));
                canvas.width = Math.round(video.videoWidth * scale);
                canvas.height = Math.round(video.videoHeight * scale);
                ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
                const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
                const code = jsQR(img.data, img.width, img.height, { inversionAttempts: 'attemptBoth' });
                if (code) text = code.data;
            }
        } catch (_) { /* keep scanning */ }
        busy = false;

        if (text && scanTimer) {
            stopScanner();                                        // stop reading, keep the window open a moment
            beepAndVibrate();
            video.style.outline = '4px solid #1f7a4c';
            setScanStatus('✓ QR code scanned', 'ok');
            setTimeout(() => { video.style.outline = 'none'; closeScanner(); handleScanned(text); }, 700);
        }
    }, 200);
}

/* Photo mode: works even over plain http, because the phone's own camera app takes the picture */
async function scanFromPhoto(file) {
    if (!file) return;
    stopScanner();
    setScanStatus('Reading the photo…', 'info');
    let text = null;
    try {
        const bmp = await createImageBitmap(file);
        if ('BarcodeDetector' in window) {
            try {
                const found = await new BarcodeDetector({ formats: ['qr_code'] }).detect(bmp);
                if (found.length) text = found[0].rawValue;
            } catch (_) { /* fall through to jsQR */ }
        }
        if (!text) {
            if (!(await loadJsQR())) {
                setScanStatus('The QR reader could not load (no internet?). Type the order code in the search box instead.', 'error');
                return;
            }
            for (const maxSide of [1000, 600, 1600]) {
                const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
                const c = document.createElement('canvas');
                c.width = Math.round(bmp.width * scale);
                c.height = Math.round(bmp.height * scale);
                const ctx = c.getContext('2d', { willReadFrequently: true });
                ctx.drawImage(bmp, 0, 0, c.width, c.height);
                const img = ctx.getImageData(0, 0, c.width, c.height);
                const code = jsQR(img.data, img.width, img.height, { inversionAttempts: 'attemptBoth' });
                if (code) { text = code.data; break; }
            }
        }
    } catch (err) {
        setScanStatus('Could not read that photo: ' + err.message, 'error');
        return;
    }
    if (!text) { setScanStatus('No QR code found in that photo. Try again, closer and in good light.', 'warn'); return; }
    beepAndVibrate();
    setScanStatus('✓ QR code scanned', 'ok');
    setTimeout(() => { closeScanner(); handleScanned(text); }, 500);
}

/* Persistent result banner above the table, so it is obvious what was scanned */
function showScanResult(kind, html) {
    const box = document.getElementById('scan-result');
    if (!box) return;
    const tones = {
        ok:    ['#e3f5ec', '#1f7a4c', 'fa-circle-check'],
        warn:  ['#fdf2df', '#a8600f', 'fa-triangle-exclamation'],
        info:  ['#e6f0fb', '#2a5fa8', 'fa-circle-info'],
        error: ['#fbe9e9', '#b83232', 'fa-circle-xmark']
    };
    const [bg, fg, icon] = tones[kind];
    box.style.display = 'flex';
    box.style.background = bg;
    box.style.borderColor = fg;
    box.style.color = fg;
    box.innerHTML = `<i class="fas ${icon}" style="font-size:22px;"></i>
        <div style="flex:1;min-width:200px;font-weight:600;line-height:1.5;">${html}</div>
        <button type="button" class="btn-sm" onclick="clearScanResult()">Clear</button>`;
    box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function clearScanResult() {
    const box = document.getElementById('scan-result');
    if (box) box.style.display = 'none';
    const search = document.getElementById('ustatus-search');
    if (search) search.value = '';
    renderUstatusList();
}

async function handleScanned(text) {
    const id = String(text).trim().replace(/^ML-PICKUP:/i, '').trim();
    await ustatusLoadOrders();                               // make sure we have the latest data
    const o = ustatusOrders.find(x => String(x.id).toLowerCase() === id.toLowerCase());

    if (!o) {
        showScanResult('error', `Scanned <strong>${ustatusEsc(id)}</strong>, but no order has that code.`);
        return;
    }

    const search = document.getElementById('ustatus-search');
    if (search) search.value = o.id;
    renderUstatusList();

    const who = `<strong>${ustatusEsc(o.id)}</strong> · ${ustatusEsc(o.customer_name)}`;
    if (o.status === 'Claimed') {
        showScanResult('info', `✓ Scanned ${who}. This order was <strong>already claimed</strong>.`);
    } else if (o.status === 'Ready') {
        const due = Number(o.amount || 0) - Number(o.paid_amount || 0);
        if (due > 0.004) {
            showScanResult('warn', `✓ Scanned ${who}. It is ready, but <strong>₱${due.toFixed(2)} is still unpaid</strong>. Collect it in the POS first, then tap "Claimed".`);
        } else {
            showScanResult('ok', `✓ Scanned ${who}. Ready and paid. Tap <strong>"Claimed"</strong> below to hand it over.`);
        }
    } else {
        showScanResult('info', `✓ Scanned ${who}. It is still <strong>${ustatusEsc(o.status)}</strong>, not ready for pickup yet.`);
    }
}

/* ---------- init ---------- */

async function ustatusInit() {
    try {
        if (typeof api !== 'function' || typeof requireRole !== 'function') {
            throw new Error('api_client.js did not define api() / requireRole(). Check the file path and the Console for errors.');
        }

        const tbody  = document.getElementById('ustatus-tbody');
        const search = document.getElementById('ustatus-search');
        const filter = document.getElementById('ustatus-filter-btn');

        tbody?.addEventListener('click', e => {
            const btn = e.target.closest('button[data-action]');
            if (!btn || btn.disabled) return;
            const { action, id, status } = btn.dataset;
            if (action === 'advance') {
                ustatusChange('order_status', { id, status }, `Order ${id} → ${status}`, 'success');
            } else if (action === 'undo') {
                ustatusChange('order_undo', { id, restore_status: status }, `Order ${id} reverted to ${status}.`, 'info');
            }
        });

        document.getElementById('ustatus-scan-btn')?.addEventListener('click', openScanner);
        document.getElementById('scan-photo')?.addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; scanFromPhoto(f); });
        document.addEventListener('keydown', e => { if (e.key === 'Escape') closeScanner(); });
        search?.addEventListener('input', renderUstatusList);
        filter?.addEventListener('click', renderUstatusList);

        const allowed = await ustatusWithTimeout(requireRole('attendant'), 'requireRole');
        if (!allowed) {
            ustatusMessage('Access denied. Please log in as an attendant.', true);
            return;
        }

        // Prefill search if we came from Search Orders
        try {
            const preId = sessionStorage.getItem('ml_selected_order');
            if (preId) {
                if (search) search.value = preId;
                sessionStorage.removeItem('ml_selected_order');
            }
        } catch (_) { /* storage unavailable, ignore */ }

        await ustatusLoadOrders();

        // arriving from the dashboard's "Scan pickup QR" card
        if (new URLSearchParams(location.search).get('scan')) openScanner();

        // Keep the list fresh without a manual reload
        setInterval(() => {
            if (!ustatusBusy && !document.hidden) ustatusLoadOrders();
        }, 10000);
    } catch (err) {
        console.error('[Ustatus] init failed:', err);
        ustatusMessage('Page failed to start: ' + err.message, true);
    }
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', ustatusInit);
} else {
    ustatusInit();
}