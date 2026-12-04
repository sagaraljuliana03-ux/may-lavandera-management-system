/* ============================================================
   MESSAGES (staff): inbox of customer chats + reply
   ============================================================ */

let threads = [];
let activeId = null;
let activeMsgs = [];
let lastMsgId = 0;
let sending = false;

const q = id => document.getElementById(id);

function initialsOf(name) {
    return (name || '?').split(' ').map(p => p[0]).slice(0, 2).join('').toUpperCase();
}
function nearBottom(el) { return el.scrollHeight - el.scrollTop - el.clientHeight < 80; }

/* ---------- list of conversations ---------- */
function renderThreads() {
    const wrap = q('thread-list');
    const totalUnread = threads.reduce((s, t) => s + t.unread, 0);
    const badge = q('total-unread');
    badge.style.display = totalUnread ? '' : 'none';
    badge.textContent = totalUnread;

    if (!threads.length) {
        wrap.innerHTML = '<div class="list-empty"><i class="fas fa-inbox" style="font-size:30px;color:#7ee3e9;display:block;margin-bottom:8px;"></i>No customer messages yet.</div>';
        return;
    }
    wrap.innerHTML = threads.map(t => `
        <div class="thread ${t.customer_id === activeId ? 'active' : ''} ${t.unread ? 'unread' : ''}" data-id="${t.customer_id}">
            <div class="t-avatar">${escapeHtml(initialsOf(t.name))}</div>
            <div class="t-body">
                <div class="t-name"><span>${escapeHtml(t.name)}</span><span class="t-time">${escapeHtml(timeAgo(t.last_at))}</span></div>
                <div class="t-last">${t.last_role === 'staff' ? 'You: ' : ''}${escapeHtml(String(t.last_body || '').replace(/\s+/g, ' '))}</div>
            </div>
            ${t.unread ? `<span class="t-unread">${t.unread}</span>` : ''}
        </div>`).join('');
}

async function loadThreads() {
    try {
        threads = await api('msg_threads');
        renderThreads();
    } catch (err) {
        q('thread-list').innerHTML = `<div class="list-empty" style="color:#b83232;">Could not load messages: ${escapeHtml(err.message)}</div>`;
    }
}

/* ---------- one conversation ---------- */
function renderStream(force) {
    const box = q('msg-stream');
    const newest = activeMsgs.length ? activeMsgs[activeMsgs.length - 1].id : 0;
    if (!force && newest === lastMsgId && box.dataset.count === String(activeMsgs.length)) return;
    const stick = nearBottom(box) || force;
    lastMsgId = newest;
    box.dataset.count = String(activeMsgs.length);

    if (!activeMsgs.length) {
        box.innerHTML = '<div class="msg-empty">No messages in this conversation yet.</div>';
        return;
    }
    box.innerHTML = activeMsgs.map(m => {
        const mine = m.sender_role === 'staff';
        return `
            <div class="bubble-wrap ${mine ? 'me' : 'them'}">
                ${m.order_id ? `<div class="bubble-order">ORDER ${escapeHtml(m.order_id)}</div>` : ''}
                <div class="bubble">${escapeHtml(m.body)}</div>
                <div class="bubble-meta">${mine ? escapeHtml(m.sender_name || 'Staff') : 'Customer'} · ${escapeHtml(formatTime(m.created_at))}</div>
            </div>`;
    }).join('');
    if (stick) box.scrollTop = box.scrollHeight;
}

async function openThread(id, fresh) {
    try {
        const d = await api('msg_thread', { query: `customer_id=${encodeURIComponent(id)}` });
        activeId = Number(id);
        activeMsgs = d.messages;
        q('chat-head').style.display = '';
        q('msg-compose').style.display = '';
        q('chat-name').textContent = d.customer.name;
        q('chat-contact').textContent = [d.customer.phone, d.customer.email].filter(Boolean).join(' · ');
        renderStream(!!fresh);
        if (fresh) {
            q('msg-layout').classList.add('show-chat');
            q('reply-input').focus();
        }
        // the thread is now read: refresh the list + sidebar badge
        await loadThreads();
        if (typeof refreshMsgBadge === 'function') refreshMsgBadge();
    } catch (err) {
        showToast(err.message, 'error');
    }
}

async function sendReply() {
    if (sending || !activeId) return;
    const input = q('reply-input');
    const body = input.value.trim();
    if (!body) return;
    sending = true;
    q('reply-send').disabled = true;
    try {
        const row = await api('msg_reply', { method: 'POST', body: { customer_id: activeId, body } });
        input.value = '';
        input.style.height = 'auto';
        activeMsgs.push(row);
        renderStream(true);
        loadThreads();
    } catch (err) {
        showToast(err.message, 'error');
    } finally {
        sending = false;
        q('reply-send').disabled = false;
        input.focus();
    }
}

document.addEventListener('DOMContentLoaded', async () => {
    if (!await requireRole('attendant')) return;

    q('thread-list').addEventListener('click', e => {
        const t = e.target.closest('.thread');
        if (t) openThread(t.dataset.id, true);
    });
    q('msg-back').addEventListener('click', () => q('msg-layout').classList.remove('show-chat'));
    q('reply-send').addEventListener('click', sendReply);
    const input = q('reply-input');
    input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendReply(); } });
    input.addEventListener('input', () => { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, 120) + 'px'; });

    await loadThreads();
    // open a conversation straight away if we came from a link: Messages.html?customer=12
    const pre = new URLSearchParams(location.search).get('customer');
    if (pre) openThread(pre, true);

    setInterval(() => {
        if (document.hidden) return;
        loadThreads();
        if (activeId) openThread(activeId, false);
    }, 6000);
});