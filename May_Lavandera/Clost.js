/* ============================================================
   CUSTOMER: report a lost item (description + photos)
   ============================================================ */

const LOST_MAX_PHOTOS = 3;
const LOST_MAX_SIDE = 1000;      // photos are shrunk to this size before upload
let lostPhotos = [];             // array of JPEG data URLs
let lostBusy = false;

/* ---------- photos ---------- */

function lostShrinkImage(file) {
    return new Promise((resolve, reject) => {
        if (!file.type.startsWith('image/')) { reject(new Error('Please choose an image file.')); return; }
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('Could not read that file.'));
        reader.onload = () => {
            const img = new Image();
            img.onerror = () => reject(new Error('That image could not be opened.'));
            img.onload = () => {
                const scale = Math.min(1, LOST_MAX_SIDE / Math.max(img.width, img.height));
                const w = Math.round(img.width * scale), h = Math.round(img.height * scale);
                const canvas = document.createElement('canvas');
                canvas.width = w; canvas.height = h;
                const ctx = canvas.getContext('2d');
                ctx.fillStyle = '#fff';
                ctx.fillRect(0, 0, w, h);
                ctx.drawImage(img, 0, 0, w, h);
                resolve(canvas.toDataURL('image/jpeg', 0.8));
            };
            img.src = reader.result;
        };
        reader.readAsDataURL(file);
    });
}

function renderPhotoRow() {
    const row = document.getElementById('photo-row');
    const thumbs = lostPhotos.map((src, i) => `
        <div class="photo-thumb">
            <img src="${src}" alt="Photo ${i + 1}">
            <button type="button" data-remove="${i}" aria-label="Remove photo"><i class="fas fa-times"></i></button>
        </div>`).join('');
    const addBtn = lostPhotos.length < LOST_MAX_PHOTOS
        ? `<button type="button" class="photo-add" id="photo-add"><i class="fas fa-camera" style="font-size:18px;"></i> Add photo</button>`
        : '';
    row.innerHTML = thumbs + addBtn;
}

async function onPhotosChosen(e) {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    for (const f of files) {
        if (lostPhotos.length >= LOST_MAX_PHOTOS) { showToast('You can add up to 3 photos.', 'info'); break; }
        try { lostPhotos.push(await lostShrinkImage(f)); }
        catch (err) { showToast(err.message, 'error'); }
    }
    renderPhotoRow();
}

/* ---------- data ---------- */

async function loadOrderOptions() {
    const sel = document.getElementById('lost-order');
    try {
        const orders = await api('order_list');
        orders.forEach(o => {
            const opt = document.createElement('option');
            opt.value = o.id;
            opt.textContent = `${o.id} · ${o.service} · ${o.status}`;
            sel.appendChild(opt);
        });
        const pre = new URLSearchParams(location.search).get('order');
        if (pre && orders.some(o => String(o.id) === pre)) sel.value = pre;
    } catch (_) { /* optional field: ignore */ }
}

async function loadMyReports() {
    const wrap = document.getElementById('my-reports');
    let list;
    try { list = await api('lost_mine'); }
    catch (err) {
        wrap.innerHTML = `<div style="color:#b83232;">Could not load your reports: ${escapeHtml(err.message)}</div>`;
        return;
    }
    if (!list.length) {
        wrap.innerHTML = `<div style="color:#55607a;">You haven't reported anything yet.</div>`;
        return;
    }
    wrap.innerHTML = list.map(r => {
        const st = r.status;
        const cls = st === 'Found' || st === 'Claimed' ? 'found' : st === 'Not Found' ? 'notfound' : 'open';
        const label = st === 'Found' ? 'Found · ready to claim' : st;
        const photos = (r.photo_list || []).map(p =>
            `<a href="${escapeHtml(p)}" target="_blank" rel="noopener"><img src="${escapeHtml(p)}" alt="Photo"></a>`).join('');

        let result = '';
        if (st === 'Found') {
            result = `<div style="margin-top:8px;padding:10px 12px;background:#e3f5ec;color:#1f7a4c;border-radius:10px;font-size:13px;">
                <strong>Good news, it was found!</strong> Please claim it at the counter.<br>
                <span>Where: ${escapeHtml(r.resolution_note || '—')}</span></div>`;
        } else if (st === 'Claimed') {
            result = `<div style="margin-top:8px;font-size:13px;color:#1f7a4c;"><i class="fas fa-check"></i> You claimed this item.</div>`;
        } else if (st === 'Not Found') {
            result = `<div style="margin-top:8px;padding:10px 12px;background:#fbe9e9;color:#b83232;border-radius:10px;font-size:13px;">
                <strong>Sorry, we couldn't find it.</strong><br>
                Compensation offered: ${escapeHtml(r.compensation || '—')}
                ${r.resolution_note ? `<br><span style="color:#55607a;">${escapeHtml(r.resolution_note)}</span>` : ''}
                <br><span style="color:#55607a;">Please visit the counter to arrange this.</span></div>`;
        }

        return `
            <div class="report-item">
                <div style="display:flex;justify-content:space-between;gap:10px;align-items:center;">
                    <strong style="color:#1b1f3b;">${escapeHtml(r.id)}</strong>
                    <span class="rbadge ${cls}">${escapeHtml(label)}</span>
                </div>
                <div style="color:#2d3547;font-size:14px;margin-top:6px;">${escapeHtml(r.description)}</div>
                ${r.related_order_id ? `<div style="color:#8b93a7;font-size:12px;margin-top:4px;">Order ${escapeHtml(r.related_order_id)}</div>` : ''}
                ${photos ? `<div class="rphotos">${photos}</div>` : ''}
                ${result}
                <div style="color:#8b93a7;font-size:12px;margin-top:6px;">${escapeHtml(formatTime(r.reported_at))}</div>
            </div>`;
    }).join('');
}

/* ---------- submit ---------- */

async function submitReport() {
    if (lostBusy) return;
    const desc = document.getElementById('lost-desc').value.trim();
    const orderId = document.getElementById('lost-order').value;

    if (!desc) { showToast('Please describe the missing item.', 'error'); return; }

    const btn = document.getElementById('lost-submit');
    lostBusy = true;
    btn.disabled = true;
    try {
        await api('lost_report', {
            method: 'POST',
            body: { description: desc, order_id: orderId || null, photos: lostPhotos }
        });
        showToast('Report sent. The shop has been notified.', 'success');
        document.getElementById('lost-desc').value = '';
        document.getElementById('lost-order').value = '';
        lostPhotos = [];
        renderPhotoRow();
        await loadMyReports();
    } catch (err) {
        showToast(err.message, 'error');
    } finally {
        lostBusy = false;
        btn.disabled = false;
    }
}

/* ---------- init ---------- */

document.addEventListener('DOMContentLoaded', async () => {
    if (!await requireRole('customer')) return;

    document.getElementById('photo-input').addEventListener('change', onPhotosChosen);
    document.getElementById('photo-row').addEventListener('click', e => {
        if (e.target.closest('#photo-add')) { document.getElementById('photo-input').click(); return; }
        const rm = e.target.closest('button[data-remove]');
        if (rm) { lostPhotos.splice(Number(rm.dataset.remove), 1); renderPhotoRow(); }
    });
    document.getElementById('lost-submit').addEventListener('click', submitReport);

    await Promise.all([loadOrderOptions(), loadMyReports()]);
});