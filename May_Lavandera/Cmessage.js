/* ============================================================
   CUSTOMER MESSAGES: chat with the shop
   ============================================================ */

let chatBusy = false;
let lastSeenId = 0;
let chatMessages = [];

function nearBottom(el) { return el.scrollHeight - el.scrollTop - el.clientHeight < 80; }

function renderChat(force) {
    const box = document.getElementById('chat-body');
    if (!box) return;
    const newestId = chatMessages.length ? chatMessages[chatMessages.length - 1].id : 0;
    if (!force && newestId === lastSeenId && box.dataset.count === String(chatMessages.length)) return;

    const stick = nearBottom(box) || force || lastSeenId === 0;
    lastSeenId = newestId;
    box.dataset.count = String(chatMessages.length);

    if (!chatMessages.length) {
        box.innerHTML = `<div class="chat-empty"><i class="fas fa-comments" style="font-size:34px;color:#7ee3e9;display:block;margin-bottom:10px;"></i>No messages yet.<br>Tell us what happened and we will help you.</div>`;
        return;
    }
    box.innerHTML = chatMessages.map(m => {
        const mine = m.sender_role === 'customer';
        const who = mine ? 'You' : `${escapeHtml(m.sender_name || 'Shop')} · May Lavandera`;
        return `
            <div class="bubble-wrap ${mine ? 'me' : 'them'}">
                ${m.order_id ? `<div class="bubble-order">ORDER ${escapeHtml(m.order_id)}</div>` : ''}
                <div class="bubble">${escapeHtml(m.body)}</div>
                <div class="bubble-meta">${who} · ${escapeHtml(formatTime(m.created_at))}</div>
            </div>`;
    }).join('');
    if (stick) box.scrollTop = box.scrollHeight;
}

async function loadChat(force) {
    try {
        chatMessages = await api('msg_mine', { query: 'mark=1' });
        renderChat(force);
        if (typeof refreshChatBadge === 'function') refreshChatBadge();
    } catch (err) {
        if (force) document.getElementById('chat-body').innerHTML = `<div class="chat-empty" style="color:#b83232;">Could not load messages: ${escapeHtml(err.message)}</div>`;
    }
}

async function loadOrderOptions() {
    const sel = document.getElementById('chat-order');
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
    } catch (_) { /* optional */ }
}

async function sendMessage() {
    if (chatBusy) return;
    const input = document.getElementById('chat-input');
    const btn = document.getElementById('chat-send');
    const body = input.value.trim();
    if (!body) return;

    chatBusy = true;
    btn.disabled = true;
    try {
        const row = await api('msg_send', { method: 'POST', body: { body, order_id: document.getElementById('chat-order').value || null } });
        input.value = '';
        input.style.height = 'auto';
        chatMessages.push(row);
        renderChat(true);
        document.getElementById('chat-order').value = '';
    } catch (err) {
        showToast(err.message, 'error');
    } finally {
        chatBusy = false;
        btn.disabled = false;
        input.focus();
    }
}

document.addEventListener('DOMContentLoaded', async () => {
    if (!await requireRole('customer')) return;

    const input = document.getElementById('chat-input');
    document.getElementById('chat-send').addEventListener('click', sendMessage);
    input.addEventListener('keydown', e => {
        if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage(); }
    });
    input.addEventListener('input', () => { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, 120) + 'px'; });

    await Promise.all([loadOrderOptions(), loadChat(true)]);
    setInterval(() => { if (!document.hidden) loadChat(false); }, 5000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) loadChat(false); });
});