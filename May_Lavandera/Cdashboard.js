/* ============================================================
   CUSTOMER DASHBOARD
   ============================================================ */

let currentUser = null;
let myOrders = [];

function initials(name) {
    return (name || '?').split(' ').map(p => p[0]).slice(0, 2).join('').toUpperCase();
}

function greetingForHour() {
    const h = new Date().getHours();
    if (h < 12) return 'GOOD MORNING';
    if (h < 18) return 'GOOD AFTERNOON';
    return 'GOOD EVENING';
}

function renderProfile() {
    if (!currentUser) return;
    const first = (currentUser.name || '').split(' ')[0];

    const heroName = document.getElementById('hero-name');
    if (heroName) heroName.textContent = first || 'there';

    const heroGreet = document.getElementById('hero-greeting');
    if (heroGreet) heroGreet.textContent = greetingForHour();

    const pName = document.getElementById('profile-name');
    if (pName) pName.textContent = first || 'You';

    const pAvatar = document.getElementById('profile-avatar');
    if (pAvatar) pAvatar.textContent = initials(currentUser.name);
}

/* ---------- Orders ---------- */
async function loadOrders() {
    try { myOrders = await api('order_list'); }
    catch { myOrders = []; }
}

function pickActiveOrder() {
    return myOrders.find(o => ['Received','Washing','Drying','Ready'].includes(o.status)) || null;
}

const PROGRESS_PCT = { Received: 15, Washing: 40, Drying: 65, Ready: 90, Claimed: 100 };

function renderActiveOrder() {
    const o = pickActiveOrder();
    const badge   = document.getElementById('order-badge');
    const heading = document.getElementById('order-heading');
    const summary = document.getElementById('order-summary');
    const received = document.getElementById('order-received');
    const readyBy  = document.getElementById('order-ready-by');
    const fill     = document.getElementById('progress-fill');
    const steps    = document.querySelectorAll('#progress-steps .progress-step');

    if (!o) {
        if (badge) badge.textContent = 'NO ACTIVE ORDER';
        if (heading) heading.textContent = 'Nothing in progress right now.';
        if (summary) summary.textContent = 'Book a pickup to get started.';
        if (received) received.textContent = '—';
        if (readyBy)  readyBy.textContent = '—';
        if (fill) fill.style.width = '0%';
        steps.forEach(s => { s.classList.remove('done', 'current'); });
        return;
    }

    if (badge)   badge.textContent = `${o.id} — ${o.status.toUpperCase()}`;
    if (heading) heading.textContent = o.status === 'Ready'
        ? 'Your laundry is ready for pickup!'
        : `Your laundry is ${o.status.toLowerCase()}.`;
    if (summary) summary.textContent = `${o.service} · ${o.weight_kg}kg · ${o.items} items`;
    if (received) received.textContent = formatTime(o.receivedAt || o.received_at);
    if (readyBy)  readyBy.textContent = o.readyAt ? formatTime(o.readyAt) : '—';
    if (fill)     fill.style.width = `${PROGRESS_PCT[o.status] || 15}%`;

    // Mark step states
    const stepOrder = ['Received','Washing','Drying','Ready'];
    const idx = stepOrder.indexOf(o.status);
    steps.forEach((el, i) => {
        const stepName = el.dataset.step;
        el.classList.remove('done', 'current');
        if (idx === -1) return;
        if (i < idx) el.classList.add('done');
        else if (i === idx) el.classList.add('current');
    });
}

function goTrack() {
    const o = pickActiveOrder();
    if (o) sessionStorage.setItem('ml_selected_order', o.id);
    window.location.href = 'Torder.html';
}

/* ---------- Activity ---------- */
function renderActivity() {
    const wrap = document.getElementById('activity-list');
    if (!wrap) return;

    if (!myOrders.length) {
        wrap.innerHTML = `<div class="activity-item"><div class="activity-body"><div class="activity-title">No activity yet.</div><div class="activity-time">Place your first order to see it here.</div></div></div>`;
        return;
    }

    wrap.innerHTML = myOrders.slice(0, 5).map(o => {
        const cls = o.status === 'Claimed' ? 'done' : o.status === 'Ready' ? 'info' : 'active';
        const icon = o.status === 'Claimed' ? 'fa-check' : o.status === 'Ready' ? 'fa-box-open' : 'fa-soap';
        return `
            <div class="activity-item">
                <div class="activity-icon ${cls}"><i class="fas ${icon}"></i></div>
                <div class="activity-body">
                    <div class="activity-title"><strong>${escapeHtml(o.id)}</strong> — ${escapeHtml(o.status)}</div>
                    <div class="activity-time">${escapeHtml(o.service)} · ${o.weight_kg}kg · ${formatTime(o.receivedAt || o.received_at)}</div>
                </div>
            </div>`;
    }).join('');
}

/* ---------- Hero stats ---------- */
function renderHeroStats() {
    const active    = myOrders.filter(o => ['Received','Washing','Drying','Ready'].includes(o.status)).length;
    const completed = myOrders.filter(o => o.status === 'Claimed').length;
    const a = document.getElementById('hero-active-orders');
    const c = document.getElementById('hero-completed');
    if (a) a.textContent = active;
    if (c) c.textContent = completed;
}

/* ---------- Fresh points ----------
   1 point for every PHP 10 on CLAIMED orders (an order counts once it is picked up).
   Every 500 points = a free wash reward. Tier is based on lifetime points. */
const POINTS_PER_PESO = 1 / 10;
const REWARD_AT = 500;

function computePoints() {
    return myOrders
        .filter(o => o.status === 'Claimed')
        .reduce((sum, o) => sum + Math.floor(Number(o.amount || 0) * POINTS_PER_PESO), 0);
}

function renderPoints() {
    const pts = computePoints();
    const heroPts = document.getElementById('hero-points');
    if (heroPts) heroPts.textContent = pts.toLocaleString('en-PH');

    const inCycle = pts % REWARD_AT;
    const earned  = Math.floor(pts / REWARD_AT);
    const toNext  = REWARD_AT - inCycle;

    const text = document.getElementById('loyalty-text');
    if (text) {
        text.innerHTML = `You have <strong>${pts.toLocaleString('en-PH')} points</strong>. ` +
            `<strong>${toNext} more</strong> to your next free wash` +
            (earned ? ` (${earned} reward${earned === 1 ? '' : 's'} earned so far).` : '.');
    }
    const fill = document.getElementById('loyalty-fill');
    if (fill) fill.style.width = `${Math.round((inCycle / REWARD_AT) * 100)}%`;

    const tier = document.getElementById('loyalty-tier');
    if (tier) tier.textContent = pts >= 1000 ? 'Gold Tier' : pts >= 250 ? 'Silver Tier' : 'Bronze Tier';
}

/* ---------- Ready banner ---------- */
function renderReadyBanner() {
    const banner = document.getElementById('ready-banner');
    if (!banner) return;
    const ready = myOrders.filter(o => o.status === 'Ready');
    if (!ready.length) { banner.style.display = 'none'; return; }
    banner.style.display = 'block';
    const latest = ready[0];
    banner.innerHTML = `
        <div style="display:flex;align-items:center;gap:16px;">
            <div style="width:44px;height:44px;border-radius:12px;background:#1f7a4c;color:#fff;display:flex;align-items:center;justify-content:center;font-size:20px;flex-shrink:0;">
                <i class="fas fa-box-open"></i>
            </div>
            <div style="flex:1;min-width:0;">
                <div style="font-weight:800;color:#1f7a4c;font-size:15px;">Order ${escapeHtml(latest.id)} is ready for pickup!</div>
                <div style="color:#2d3547;font-size:13px;margin-top:2px;">${escapeHtml(latest.service)} · ${latest.weight_kg}kg. Bring your pickup pass or claim it at the counter.</div>
            </div>
            <a href="Claundry.html" style="background:#1f7a4c;color:#fff;text-decoration:none;padding:10px 18px;border-radius:10px;font-weight:700;font-size:13px;white-space:nowrap;">Claim now</a>
        </div>`;
}

/* ---------- Booking modal ---------- */
function openBookingModal() {
    const m = document.getElementById('booking-modal');
    if (m) m.style.display = 'flex';
}
function closeBookingModal() {
    const m = document.getElementById('booking-modal');
    if (m) m.style.display = 'none';
}
async function submitBooking(e) {
    e.preventDefault();
    const service = document.getElementById('booking-service').value;
    const weight  = parseFloat(document.getElementById('booking-weight').value);
    const items   = parseInt(document.getElementById('booking-items').value, 10);
    const notes   = document.getElementById('booking-notes').value.trim();

    if (!(weight > 0) || !(items > 0)) {
        showToast('Weight and items must be greater than zero.', 'error');
        return;
    }
    try {
        const res = await api('order_create', {
            method: 'POST',
            body: { service, weight, items, notes }
        });
        showToast(`Booking confirmed! Order ${res.id} created.`, 'success');
        closeBookingModal();
        await refreshAll();
    } catch (err) {
        showToast(err.message, 'error');
    }
}

/* ---------- Refresh ---------- */
async function refreshAll() {
    await loadOrders();
    renderActiveOrder();
    renderActivity();
    renderHeroStats();
    renderPoints();
    renderReadyBanner();
}

document.addEventListener('DOMContentLoaded', async () => {
    currentUser = await requireRole('customer');
    if (!currentUser) return;
    renderProfile();
    await refreshAll();
    setInterval(refreshAll, 8000);
});

document.addEventListener('visibilitychange', () => {
    if (!document.hidden) refreshAll();
});