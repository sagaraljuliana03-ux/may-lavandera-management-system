/* ============================================================
   API CLIENT — shared by all pages
   ============================================================ */

const API = 'api.php';

const TAB_KEY = 'ml_tab_token';
function getTabToken() { try { return sessionStorage.getItem(TAB_KEY) || ''; } catch { return ''; } }
function setTabToken(t) { try { t ? sessionStorage.setItem(TAB_KEY, t) : sessionStorage.removeItem(TAB_KEY); } catch {} }

async function api(action, { method = 'GET', body = null, query = '' } = {}) {
    const url = `${API}?action=${action}${query ? '&' + query : ''}`;
    const headers = {};
    const token = getTabToken();
    if (token) headers['X-Tab-Token'] = token;
    const opts = { method, credentials: 'same-origin', headers };
    if (body) {
        headers['Content-Type'] = 'application/json';
        opts.body = JSON.stringify(body);
    }
    const res = await fetch(url, opts);
    const json = await res.json().catch(() => ({}));
    if (res.status === 401 && !/login\.html$/i.test(window.location.pathname)) {
        setTabToken('');
        window.location.replace('login.html');
        throw new Error(json.error || 'Session expired. Please sign in again.');
    }
    if (!res.ok) throw new Error(json.error || 'Request failed');
    return json.data !== undefined ? json.data : json;
}

function escapeHtml(str) {
    return String(str ?? '').replace(/[&<>"']/g, c => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[c]);
}

function showToast(message, type = 'success') {
    const container = document.getElementById('toast-container');
    if (!container) { alert(message); return; }
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    const icon = type === 'success' ? 'fa-check-circle'
               : type === 'error'   ? 'fa-exclamation-circle'
               : 'fa-info-circle';
    toast.innerHTML = `<i class="fas ${icon}"></i> <span>${escapeHtml(message)}</span>`;
    container.appendChild(toast);
    setTimeout(() => {
        toast.classList.add('fade-out');
        setTimeout(() => toast.remove(), 300);
    }, 3000);
}

/* ---------- Logout ---------- */
async function logout() {
    try { await api('logout', { method: 'POST' }); } catch (e) {}
    setTabToken('');
    window.location.replace('login.html');
}

function openLogoutModal() {
    const modal = document.getElementById('logout-modal');
    if (modal) modal.classList.add('active');
    else if (confirm('Log out?')) logout();
}

function closeLogoutModal() {
    const modal = document.getElementById('logout-modal');
    if (modal) modal.classList.remove('active');
}

async function confirmLogout() {
    const modal = document.getElementById('logout-modal');
    if (modal) modal.classList.remove('active');
    await logout();
}

/* ---------- Auth guard ---------- */
async function requireRole(role) {
    try {
        const res = await api('me');
        const u = (res && res.user !== undefined) ? res.user : res;
        if (!u) { window.location.replace('login.html'); return null; }
        if (role && u.role !== role) {
            if (u.role === 'attendant') window.location.replace('Adashboard.html');
            else                        window.location.replace('Cdashboard.html');
            return null;
        }
        if (!u.name) u.name = 'Admin';
        return u;
    } catch (e) {
        console.error('Auth error:', e);
        window.location.replace('login.html');
        return null;
    }
}

/* ---------- Date helpers ---------- */
/* server times look like "2026-12-02 10:00:00"; Safari needs the "T" */
function toDate(v) {
    if (v instanceof Date) return v;
    return new Date(String(v).replace(' ', 'T'));
}

function timeAgo(iso) {
    if (!iso) return '';
    const s = Math.floor((Date.now() - toDate(iso).getTime()) / 1000);
    if (s < 60) return 'just now';
    if (s < 3600) return `${Math.floor(s / 60)} min ago`;
    if (s < 86400) return `${Math.floor(s / 3600)} hr ago`;
    return `${Math.floor(s / 86400)} day(s) ago`;
}

function formatTime(iso) {
    if (!iso) return '';
    const d = toDate(iso), now = new Date();
    const t = d.toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit', hour12: true });
    return d.toDateString() === now.toDateString()
        ? `Today, ${t}`
        : `${d.toLocaleDateString('en-PH', { month: 'short', day: 'numeric' })}, ${t}`;
}

function formatDate(iso) {
    if (!iso) return '—';
    const d = toDate(iso);
    return d.toLocaleDateString('en-PH', { month: 'long', day: 'numeric', year: 'numeric' });
}

/* ---------- Topbar user badge ---------- */
function applyUserBadge() {
    const nameEl   = document.querySelector('.user-profile span');
    const avatarEl = document.querySelector('.user-profile .avatar');
    if (!nameEl && !avatarEl) return;

    const saved = (sessionStorage.getItem('ml_user_name') || '').trim();
    if (!saved) return;

    if (nameEl) nameEl.textContent = saved;
    if (avatarEl) {
        const parts = saved.split(/\s+/).filter(Boolean);
        avatarEl.textContent = ((parts[0]?.[0] || '?') + (parts[1]?.[0] || '')).toUpperCase();
    }
}

/* ---------- Reveal the Admin nav link for super admins only ---------- */
async function revealAdminNav() {
    const nav = document.getElementById('nav-admin');
    if (!nav) return;
    try {
        const res = await api('me');
        const u = (res && res.user !== undefined) ? res.user : res;
        if (u && Number(u.is_super) === 1) {
            nav.style.display = '';
            document.querySelectorAll(".sidebar li[onclick*='Adashboard.html']").forEach(li => {
                li.setAttribute('onclick', "window.location.href='Sdashboard.html'");
            });
        } else {
            nav.style.display = 'none';
        }
    } catch (_) {
        nav.style.display = 'none';
    }
}

/* ---------- Global listeners ---------- */
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeLogoutModal(); });
document.addEventListener('click', (e) => {
    const modal = document.getElementById('logout-modal');
    if (modal && e.target === modal) closeLogoutModal();
});

/* ---------- Attendant: new lost-item report alert ---------- */
let lostBadgeLast = 0;
async function refreshLostBadge() {
    const link = document.querySelector('.sidebar li[onclick*="LostItems"]');
    if (!link) return;
    try {
        const res = await api('lost_unseen');
        const count = Number(res.count) || 0;
        let b = link.querySelector('.lost-badge');
        if (count > 0) {
            if (!b) {
                b = document.createElement('span');
                b.className = 'lost-badge';
                b.style.cssText = 'margin-left:auto;background:#b83232;color:#fff;border-radius:999px;padding:2px 9px;font-size:12px;font-weight:800;';
                link.appendChild(b);
            }
            b.textContent = count;
        } else if (b) {
            b.remove();
        }
        if (count > lostBadgeLast) showToast('New lost item report from a customer.', 'info');
        lostBadgeLast = count;
    } catch (_) { }
}

/* ---------- Customer notifications: bell on every customer page + pop-up alerts ---------- */
let notifSeen = null;   // ids already shown on this page (null = first load not done yet)

function renderNotifList(list) {
    const wrap = document.getElementById('notif-list');
    if (!wrap) return;
    if (!list.length) {
        wrap.innerHTML = `<div style="padding:24px 18px;text-align:center;color:#55607a;font-size:14px;">No notifications yet.</div>`;
        return;
    }
    wrap.innerHTML = list.map(n => {
        const unread = !Number(n.is_read);
        const icon = n.channel === 'sms' ? 'fa-comment-sms' : 'fa-bell';
        return `
        <div style="padding:14px 18px;border-bottom:1px solid #ebe6db;display:flex;gap:12px;align-items:flex-start;background:${unread ? '#f4fdfe' : '#fff'};">
            <div style="width:32px;height:32px;border-radius:8px;background:${unread ? '#e0fafc' : '#fbfaf7'};color:${unread ? '#0e9aa7' : '#8b93a7'};display:flex;align-items:center;justify-content:center;flex-shrink:0;">
                <i class="fas ${icon}"></i>
            </div>
            <div style="flex:1;min-width:0;">
                <div style="font-size:13px;font-weight:700;color:#1b1f3b;">${escapeHtml(n.subject || 'Notification')}</div>
                <div style="font-size:12px;color:#55607a;margin-top:2px;line-height:1.5;">${escapeHtml((n.message || '').split('\n').join(' '))}</div>
                <div style="font-size:11px;color:#8b93a7;margin-top:4px;">${timeAgo(n.sent_at)}</div>
            </div>
        </div>`;
    }).join('');
}

function toggleNotifDropdown(e) {
    if (e) e.stopPropagation();
    const dd = document.getElementById('notif-dropdown');
    if (!dd) return;
    dd.style.display = (dd.style.display === 'none' || !dd.style.display) ? 'block' : 'none';
}

async function markAllNotificationsRead(e) {
    if (e) e.stopPropagation();
    try {
        await api('notification_read_all', { method: 'POST' });
        await loadNotifications(true);
    } catch (err) {
        showToast(err.message, 'error');
    }
}

async function loadNotifications(silent) {
    let list;
    try { list = await api('notification_list'); } catch (_) { return; }
    list = list || [];

    const unread = list.filter(n => !Number(n.is_read));
    const dot = document.getElementById('notif-dot');
    if (dot) dot.style.display = unread.length ? '' : 'none';
    renderNotifList(list);

    if (silent) return;
    if (notifSeen === null) {
        // first load on this page: tell the customer what is waiting for them
        notifSeen = new Set(list.map(n => n.id));
        if (unread.length) {
            showToast(unread.length === 1 ? (unread[0].subject || 'You have a new notification.')
                                          : `You have ${unread.length} unread notifications.`, 'info');
        }
        return;
    }
    // later polls: pop up anything new
    list.filter(n => !notifSeen.has(n.id) && !Number(n.is_read)).reverse().forEach(n => {
        showToast(n.subject || 'You have a new notification.', 'info');
    });
    list.forEach(n => notifSeen.add(n.id));
}

function initNotifications() {
    const right = document.querySelector('.customer-topbar-right');
    if (!right) return;

    if (!document.getElementById('notif-bell-btn')) {
        const style = document.createElement('style');
        style.textContent = `
            #notif-bell-btn { position:relative; width:44px; height:44px; border-radius:12px; background:#fff; border:1.5px solid #ebe6db; color:#2d3547; cursor:pointer; display:flex; align-items:center; justify-content:center; font-size:16px; }
            #notif-bell-btn:hover { background:#e0fafc; border-color:#3dd0d9; color:#0e9aa7; }
            #notif-dot { position:absolute; top:9px; right:9px; width:9px; height:9px; border-radius:50%; background:#b83232; border:2px solid #fff; }
            #notif-dropdown { display:none; position:absolute; top:calc(100% + 12px); right:0; width:min(360px, 92vw); max-height:440px; overflow-y:auto; background:#fff; border:1px solid #ebe6db; border-radius:16px; box-shadow:0 20px 48px rgba(27,31,59,0.18); z-index:2500; }`;
        document.head.appendChild(style);

        const box = document.createElement('div');
        box.style.position = 'relative';
        box.innerHTML = `
            <button type="button" id="notif-bell-btn" onclick="toggleNotifDropdown(event)" aria-label="Notifications">
                <i class="fas fa-bell"></i><span id="notif-dot" style="display:none;"></span>
            </button>
            <div id="notif-dropdown">
                <div style="padding:16px 18px 12px;border-bottom:1px solid #ebe6db;display:flex;justify-content:space-between;align-items:center;">
                    <div style="font-family:'Fraunces',serif;font-size:16px;font-weight:700;color:#1b1f3b;">Notifications</div>
                    <button type="button" onclick="markAllNotificationsRead(event)" style="background:transparent;border:none;color:#0e9aa7;font-family:inherit;font-size:12px;font-weight:700;cursor:pointer;padding:4px 6px;">Mark all read</button>
                </div>
                <div id="notif-list"></div>
            </div>`;
        right.insertBefore(box, right.firstChild);
    }

    document.addEventListener('click', (e) => {
        const dd = document.getElementById('notif-dropdown');
        const bell = document.getElementById('notif-bell-btn');
        if (dd && bell && dd.style.display === 'block' && !dd.contains(e.target) && !bell.contains(e.target)) {
            dd.style.display = 'none';
        }
    });

    loadNotifications();
    setInterval(() => { if (!document.hidden) loadNotifications(); }, 8000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) loadNotifications(); });
}

/* ---------- Staff menu: hidden until the ☰ button is clicked ---------- */
function setNav(open) {
    document.body.classList.toggle('nav-open', open);
    const btn = document.getElementById('nav-toggle');
    if (btn) btn.setAttribute('aria-expanded', open ? 'true' : 'false');
}

function initSidebarDrawer() {
    const sidebar = document.querySelector('.sidebar');
    const topbar = document.querySelector('.topbar');
    if (!sidebar || !topbar || document.getElementById('nav-toggle')) return;

    const style = document.createElement('style');
    style.id = 'drawer-style';
    style.textContent = `
        /* the menu becomes a drawer on every screen size */
        .sidebar { position:fixed !important; top:0 !important; left:0 !important; bottom:0 !important; right:auto !important;
                   width:280px !important; max-width:86vw !important; height:100% !important; padding:32px 22px !important;
                   flex-direction:column !important; align-items:stretch !important; overflow-x:hidden !important; overflow-y:auto !important;
                   border-top:none !important; z-index:2000 !important;
                   transform:translateX(-105%); visibility:hidden; box-shadow:none;
                   transition:transform .25s ease, visibility .25s ease, box-shadow .25s ease; }
        body.nav-open .sidebar { transform:none; visibility:visible; box-shadow:0 0 60px rgba(16,20,31,.45); }
        .sidebar-logo { display:flex !important; padding:0 12px !important; justify-content:flex-start !important; }
        .sidebar-logo span { display:inline !important; }
        .sidebar ul { flex-direction:column !important; justify-content:flex-start !important; flex:none !important; gap:4px !important; }
        .sidebar li { flex-direction:row !important; justify-content:flex-start !important; align-items:center !important; gap:14px !important;
                      padding:15px 16px !important; font-size:16px !important; min-width:0 !important; text-align:left !important; border-radius:8px !important; }
        .sidebar li i { font-size:17px !important; width:22px !important; }
        .sidebar li.active::before { display:block !important; }
        .sidebar-bottom { margin-top:auto !important; border-left:none !important; padding-left:0 !important; padding-top:18px !important; border-top:1px solid rgba(255,255,255,.1) !important; }
        .main-content { padding-bottom:0 !important; }

        #nav-backdrop { display:none; position:fixed; inset:0; background:rgba(27,31,59,.45); backdrop-filter:blur(2px); z-index:1900; }
        body.nav-open #nav-backdrop { display:block; }

        #nav-toggle { flex-shrink:0; width:44px; height:44px; border-radius:12px; background:#fff; border:1.5px solid #ebe6db; color:#1b1f3b;
                      cursor:pointer; display:inline-flex; align-items:center; justify-content:center; font-size:18px; margin-right:6px; }
        #nav-toggle:hover { background:#e0fafc; border-color:#3dd0d9; color:#0e9aa7; }
        .topbar-left { display:flex; align-items:center; gap:10px; min-width:0; }
        @media (max-width: 720px) { #nav-toggle { width:40px; height:40px; } }`;
    document.head.appendChild(style);

    // ☰ button sits at the left of the top bar, next to the breadcrumb
    const left = document.createElement('div');
    left.className = 'topbar-left';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'nav-toggle';
    btn.setAttribute('aria-label', 'Open menu');
    btn.setAttribute('aria-expanded', 'false');
    btn.innerHTML = '<i class="fas fa-bars"></i>';
    left.appendChild(btn);
    const crumbs = topbar.querySelector('.page-crumbs');
    topbar.insertBefore(left, topbar.firstChild);
    if (crumbs) left.appendChild(crumbs);

    const backdrop = document.createElement('div');
    backdrop.id = 'nav-backdrop';
    document.body.appendChild(backdrop);

    btn.addEventListener('click', () => setNav(!document.body.classList.contains('nav-open')));
    backdrop.addEventListener('click', () => setNav(false));
    document.addEventListener('keydown', e => { if (e.key === 'Escape') setNav(false); });
    sidebar.addEventListener('click', e => { if (e.target.closest('li')) setNav(false); });
}

/* ---------- Phone layout: card-style tables + bottom nav for customers ---------- */
function labelTables() {
    document.querySelectorAll('.table-container table').forEach(t => {
        const heads = [...t.querySelectorAll('thead th')].map(h => h.textContent.trim());
        t.querySelectorAll('tbody tr').forEach(tr => {
            [...tr.children].forEach((td, i) => {
                if (td.hasAttribute('colspan')) return;
                const label = heads[i];
                if (label && td.dataset.label !== label) td.dataset.label = label;
            });
        });
    });
}

function initMobileLayout() {
    if (document.getElementById('mobile-layout-style')) return;
    const style = document.createElement('style');
    style.id = 'mobile-layout-style';
    style.textContent = `
        #customer-bottom-nav { display:none; position:fixed; left:0; right:0; bottom:0; z-index:90; background:#fff; border-top:1px solid #ebe6db; padding:6px 6px calc(6px + env(safe-area-inset-bottom, 0px)); justify-content:space-around; box-shadow:0 -4px 16px rgba(27,31,59,.06); }
        #customer-bottom-nav a { flex:1; display:flex; flex-direction:column; align-items:center; gap:3px; padding:6px 4px; border-radius:10px; font-size:11px; font-weight:700; color:#55607a; text-decoration:none; }
        #customer-bottom-nav a i { font-size:18px; }
        #customer-bottom-nav a.active { color:#0e9aa7; background:#e0fafc; }

        @media (max-width: 960px) {
            #customer-bottom-nav { display:flex; }
            .customer-main { padding-bottom: 96px !important; }
            .customer-topbar { padding:12px 14px !important; gap:10px !important; flex-wrap:nowrap !important; }
            .customer-topbar .logo-icon { font-size:17px !important; gap:10px !important; min-width:0; white-space:nowrap; }
            .customer-topbar .logo-icon i { width:36px !important; height:36px !important; font-size:15px !important; flex-shrink:0; }
            .customer-topbar-right { gap:8px !important; flex-shrink:0; }
            .customer-topbar-right .user-profile { padding:0 !important; gap:0 !important; }
            .customer-topbar-right .user-profile span { display:none !important; }
            .customer-topbar-right .avatar { width:38px !important; height:38px !important; font-size:13px !important; }
            .customer-topbar-right .logout-btn { padding:10px 12px !important; gap:0 !important; }
            .customer-topbar-right .logout-btn span { display:none !important; }
            #notif-bell-btn { width:38px !important; height:38px !important; }
            .activity-item { flex-wrap:wrap !important; }
            .activity-item .activity-body { flex:1 1 calc(100% - 64px) !important; min-width:0 !important; }
            .activity-item .activity-amount { margin-left:56px; }
            .toast { max-width:100% !important; }
            .toast span { min-width:0; overflow-wrap:anywhere; }
        }

        @media (max-width: 720px) {
            /* tables become cards so every column (status, actions...) is visible */
            .table-container { overflow:visible !important; background:transparent !important; border:none !important; box-shadow:none !important; }
            .table-container table, .table-container tbody, .table-container tr, .table-container td { display:block; width:100%; }
            .table-container thead { display:none; }
            .table-container tr { background:#fff; border:1px solid #ebe6db; border-radius:14px; margin-bottom:12px; padding:6px 14px; box-shadow:0 2px 8px rgba(27,31,59,.05); }
            .table-container td { display:flex; justify-content:space-between; align-items:flex-start; gap:14px; padding:9px 0 !important; border-bottom:1px solid #f1ede3 !important; white-space:normal !important; text-align:right; font-size:14px !important; min-width:0 !important; max-width:none !important; }
            .table-container td:last-child { border-bottom:none !important; }
            .table-container td[data-label]::before { content:attr(data-label); font-size:11px; font-weight:800; color:#8b93a7; text-transform:uppercase; letter-spacing:.06em; text-align:left; flex-shrink:0; padding-top:3px; }
            .table-container td[colspan] { display:block; text-align:center; }
            .table-container .action-cell, .table-container .cell-actions { justify-content:flex-end; }
            .table-container td.lost-desc { display:block; text-align:left; }
            .table-container td.lost-desc::before { display:block; margin-bottom:4px; }
        }`;
    document.head.appendChild(style);

    // customers: the top menu is hidden on phones, so mirror it as a bottom bar
    const links = document.querySelectorAll('.customer-nav a');
    if (links.length && !document.getElementById('customer-bottom-nav')) {
        const nav = document.createElement('nav');
        nav.id = 'customer-bottom-nav';
        links.forEach(a => nav.appendChild(a.cloneNode(true)));
        document.body.appendChild(nav);
    }

    // staff: keep table cells labelled as rows are re-rendered
    labelTables();
    let pending = false;
    new MutationObserver(() => {
        if (pending) return;
        pending = true;
        requestAnimationFrame(() => { pending = false; labelTables(); });
    }).observe(document.body, { childList: true, subtree: true });
}

/* ---------- Unread message badges ---------- */
function setBadge(el, count, inline) {
    if (!el) return;
    let b = el.querySelector('.msg-badge');
    if (count > 0) {
        if (!b) {
            b = document.createElement('span');
            b.className = 'msg-badge';
            b.style.cssText = (inline ? 'margin-left:6px;' : 'margin-left:auto;') +
                'background:#b83232;color:#fff;border-radius:999px;padding:2px 8px;font-size:11px;font-weight:800;line-height:1.4;';
            el.appendChild(b);
        }
        b.textContent = count;
    } else if (b) {
        b.remove();
    }
}

let msgBadgeLast = 0;
/* staff: customer messages nobody has read yet */
async function refreshMsgBadge() {
    const link = document.querySelector('.sidebar li[onclick*="Messages"]');
    if (!link) return;
    try {
        const res = await api('msg_unseen');
        const count = Number(res.count) || 0;
        setBadge(link, count, false);
        if (count > msgBadgeLast) showToast('New message from a customer.', 'info');
        msgBadgeLast = count;
    } catch (_) { }
}

/* customer: shop replies that have not been read yet */
async function refreshChatBadge() {
    const links = document.querySelectorAll('a[href="Cmessage.html"]');
    if (!links.length) return;
    try {
        const res = await api('msg_unread');
        const count = Number(res.count) || 0;
        links.forEach(a => setBadge(a, count, true));
    } catch (_) { }
}

/* ---------- Init on every page with a sidebar ---------- */
document.addEventListener('DOMContentLoaded', () => {
    initMobileLayout();
    initSidebarDrawer();
    if (document.querySelector('.sidebar')) {
        applyUserBadge();
        revealAdminNav();
        refreshLostBadge();
        refreshMsgBadge();
        setInterval(() => { if (!document.hidden) { refreshLostBadge(); refreshMsgBadge(); } }, 10000);
    }
});

/* Customer pages (top bar instead of sidebar) */
document.addEventListener('DOMContentLoaded', () => {
    if (document.querySelector('.customer-topbar-right')) {
        initNotifications();
        refreshChatBadge();
        setInterval(() => { if (!document.hidden) refreshChatBadge(); }, 10000);
    }
});