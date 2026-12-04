/* ============================================================
   TRACK ORDER (customer)
   ============================================================ */

let currentOrder = null;

const STEP_ORDER = ['Received','Washing','Drying','Ready'];
const PROGRESS_PCT = { Received: 15, Washing: 40, Drying: 65, Ready: 90, Claimed: 100 };

async function loadOrder() {
    let id = sessionStorage.getItem('ml_selected_order');
    try {
        if (id) {
            currentOrder = await api('order_get', { query: `id=${encodeURIComponent(id)}` });
        } else {
            const list = await api('order_list');
            currentOrder = list.find(o => ['Received','Washing','Drying','Ready'].includes(o.status))
                        || list[0]
                        || null;
        }
    } catch (err) {
        showToast(err.message, 'error');
        currentOrder = null;
    }
    renderOrder();
}

function renderOrder() {
    const subtitle = document.getElementById('order-subtitle');
    const fill = document.getElementById('track-progress-fill');
    const steps = document.querySelectorAll('#progress-steps .progress-step');
    const timeline = document.getElementById('timeline');
    const lastUpdated = document.getElementById('last-updated');

    if (!currentOrder) {
        if (subtitle) subtitle.textContent = 'No order found. Book a pickup from your dashboard to get started.';
        if (fill) fill.style.width = '0%';
        if (timeline) timeline.innerHTML = '';
        return;
    }

    const o = currentOrder;
    if (subtitle) {
        subtitle.textContent = `Order ${o.id} · ${o.service} · ${o.weight_kg}kg · ${o.items} items`;
    }
    if (fill) fill.style.width = `${PROGRESS_PCT[o.status] || 15}%`;

    const idx = STEP_ORDER.indexOf(o.status);
    steps.forEach((el, i) => {
        el.classList.remove('done', 'current');
        if (idx === -1) return;
        if (i < idx) el.classList.add('done');
        else if (i === idx) el.classList.add('current');
    });

    // Timeline from history
    if (timeline) {
        const history = o.history || [];
        if (!history.length) {
            timeline.innerHTML = `<div class="step completed"><i class="fas fa-check-circle"></i> Received <span class="step-time">${formatTime(o.receivedAt || o.received_at)}</span></div>`;
        } else {
            timeline.innerHTML = history.map((h, i) => {
                const isLast = i === history.length - 1;
                const cls = isLast && o.status !== 'Claimed' ? 'active' : 'completed';
                const icon = cls === 'active' ? 'fa-dot-circle' : 'fa-check-circle';
                return `<div class="step ${cls}">
                    <i class="fas ${icon}"></i> ${escapeHtml(h.status)}
                    <span class="step-time">${formatTime(h.at)}</span>
                </div>`;
            }).join('');
        }
    }

    if (lastUpdated) lastUpdated.textContent = 'just now';
}

document.addEventListener('DOMContentLoaded', async () => {
    const me = await requireRole('customer');
    if (!me) return;
    const nameEl = document.getElementById('profile-name');
    const avEl = document.getElementById('profile-avatar');
    if (nameEl) nameEl.textContent = (me.name || '').split(' ')[0] || 'You';
    if (avEl) avEl.textContent = (me.name || '?').split(' ').map(p => p[0]).slice(0, 2).join('').toUpperCase();
    await loadOrder();
    setInterval(loadOrder, 6000);
});

document.addEventListener('visibilitychange', () => {
    if (!document.hidden) loadOrder();
});