/* ============================================================
   PICKUP PASS (customer): a QR code for every order that is Ready.
   The attendant scans it (Update Status > Scan QR) and hands over the laundry.
   QR text:  ML-PICKUP:<order id>
   ============================================================ */

const PASS_PREFIX = 'ML-PICKUP:';
let passSignature = null;

function peso(n) {
    return '₱' + Number(n || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

async function loadPasses() {
    const wrap = document.getElementById('claim-list');
    if (!wrap) return;

    let list;
    try {
        list = await api('order_list');
    } catch (err) {
        if (passSignature === null) {
            wrap.innerHTML = `<div style="color:#b83232;">Could not load your orders: ${escapeHtml(err.message)}</div>`;
        }
        return;
    }

    const ready = list.filter(o => o.status === 'Ready');
    const signature = ready.map(o => o.id + ':' + o.amount).join('|');
    if (signature === passSignature) return;          // nothing changed, keep the QR as is
    passSignature = signature;

    if (!ready.length) {
        wrap.innerHTML = `
            <div class="pickup-pass-card" style="border-style:solid;border-color:#ebe6db;">
                <div style="font-size:40px;color:#7ee3e9;margin-bottom:12px;"><i class="fas fa-qrcode"></i></div>
                <div style="font-weight:700;color:#1b1f3b;margin-bottom:6px;">No orders are ready for pickup right now.</div>
                <div class="pass-details">We will notify you as soon as your laundry is ready.</div>
                <div style="margin-top:14px;"><a href="Chistory.html" style="color:#0e9aa7;font-weight:700;">View order history</a></div>
            </div>`;
        return;
    }

    wrap.innerHTML = ready.map(o => `
        <div class="pickup-pass-card">
            <div class="pass-header">Pickup pass</div>
            <div class="qr-box" data-qr="${escapeHtml(o.id)}"></div>
            <div class="pass-code">${escapeHtml(o.id)}</div>
            <div class="pass-details">${escapeHtml(o.service)} · ${escapeHtml(o.weight_kg)}kg · ${escapeHtml(o.items)} items</div>
            <div class="pass-details"><strong>Amount: ${escapeHtml(peso(o.amount))}</strong>${o.is_paid ? ' · <span style="color:#1f7a4c;">Paid</span>' : ' · <span style="color:#a8600f;">Pay at the counter</span>'}</div>
            <div class="pass-note"><i class="fas fa-circle-info"></i> Show this QR code to the attendant to claim your laundry.</div>
        </div>`).join('');

    wrap.querySelectorAll('.qr-box').forEach(box => {
        const id = box.dataset.qr;
        try {
            box.innerHTML = makeQRSvg(PASS_PREFIX + id, 240);
        } catch (err) {
            box.innerHTML = `<div style="color:#55607a;font-size:14px;">Could not draw the QR code.<br>Tell the attendant your code: <strong>${escapeHtml(id)}</strong></div>`;
        }
    });
}

document.addEventListener('DOMContentLoaded', async () => {
    if (!await requireRole('customer')) return;
    await loadPasses();
    setInterval(() => { if (!document.hidden) loadPasses(); }, 8000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) loadPasses(); });
});