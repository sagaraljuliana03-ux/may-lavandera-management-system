/* ============================================================
   SUPER ADMIN: staff accounts, pricing, troubleshooting
   ============================================================ */

let me = null;
let staff = [];

const esc = escapeHtml;
const peso = n => '₱' + Number(n || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/* ---------- modal ---------- */

function openModal(title, bodyHtml, confirmLabel, onConfirm) {
    document.getElementById('m-title').textContent = title;
    document.getElementById('m-body').innerHTML = bodyHtml;
    const btn = document.getElementById('m-confirm');
    btn.textContent = confirmLabel;
    btn.disabled = false;
    btn.onclick = async () => {
        btn.disabled = true;
        try {
            await onConfirm();
            closeModal();
        } catch (err) {
            showToast(err.message, 'error');
            btn.disabled = false;
        }
    };
    document.getElementById('modal').classList.add('open');
    const first = document.querySelector('#m-body input, #m-body select');
    if (first) setTimeout(() => first.focus(), 50);
}

function closeModal() {
    document.getElementById('modal').classList.remove('open');
}

/* ---------- tabs ---------- */

function showTab(name) {
    document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.dataset.tab === name));
    ['accounts', 'pricing', 'trouble'].forEach(n => {
        document.getElementById('tab-' + n).style.display = n === name ? '' : 'none';
    });
    if (name === 'pricing') loadPrice();
}

/* ---------- staff accounts ---------- */

async function loadStaff() {
    const tbody = document.getElementById('acc-body');
    try {
        staff = (await api('admin_attendant_list')).map(a => ({ ...a, id: Number(a.id) }));
    } catch (err) {
        tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;color:#b83232;padding:40px;">${esc(err.message)}</td></tr>`;
        return;
    }
    document.getElementById('acc-count').textContent = `${staff.length} staff account${staff.length === 1 ? '' : 's'}`;

    tbody.innerHTML = staff.map(a => {
        const pw = a.password_state === 'secure' ? '<span class="pill green">Secure</span>'
                 : a.password_state === 'plain'  ? '<span class="pill amber">Old format</span>'
                 : '<span class="pill red">Missing</span>';
        return `
            <tr>
                <td>${esc(a.name)}${a.id === me.id ? ' <span class="muted">(you)</span>' : ''}</td>
                <td>${esc(a.username)}</td>
                <td>${esc(a.email)}</td>
                <td>${a.is_super ? '<span class="pill dark">Super admin</span>' : '<span class="pill blue">Attendant</span>'}</td>
                <td>${a.is_active ? '<span class="pill green">Active</span>' : '<span class="pill red">Deactivated</span>'}</td>
                <td>${pw}</td>
                <td><div class="cell-actions">
                    <button type="button" class="btn-sm" data-edit="${a.id}"><i class="fas fa-pen"></i> Edit</button>
                    <button type="button" class="btn-sm" data-pass="${a.id}"><i class="fas fa-key"></i> Reset password</button>
                </div></td>
            </tr>`;
    }).join('');
}

function staffForm(a) {
    const v = a || { name: '', username: '', email: '', is_active: 1, is_super: 0 };
    return `
        <label class="flabel" for="f-name">Full name</label>
        <input id="f-name" class="field" value="${esc(v.name)}" maxlength="100">
        <label class="flabel" for="f-username">Username</label>
        <input id="f-username" class="field" value="${esc(v.username)}" maxlength="20" autocomplete="off">
        <label class="flabel" for="f-email">Email</label>
        <input id="f-email" type="email" class="field" value="${esc(v.email)}" autocomplete="off">
        ${a ? '' : `
        <label class="flabel" for="f-password">Password (at least 8 characters)</label>
        <input id="f-password" type="password" class="field" autocomplete="new-password">`}
        ${a ? `<label class="check"><input type="checkbox" id="f-active" ${v.is_active ? 'checked' : ''}> Account is active (can sign in)</label>` : ''}
        <label class="check"><input type="checkbox" id="f-super" ${v.is_super ? 'checked' : ''}> Super admin (can manage staff accounts and pricing)</label>`;
}

function readStaffForm() {
    return {
        name: document.getElementById('f-name').value.trim(),
        username: document.getElementById('f-username').value.trim().toLowerCase(),
        email: document.getElementById('f-email').value.trim().toLowerCase(),
        is_super: document.getElementById('f-super').checked ? 1 : 0,
    };
}

function addStaff() {
    openModal('Add staff account', staffForm(null), 'Create account', async () => {
        const body = readStaffForm();
        body.password = document.getElementById('f-password').value;
        if (!body.name || !body.username || !body.email) throw new Error('Please fill in all fields.');
        await api('admin_attendant_create', { method: 'POST', body });
        showToast('Staff account created.', 'success');
        await loadStaff();
    });
}

function editStaff(id) {
    const a = staff.find(x => x.id === id);
    if (!a) return;
    openModal('Edit staff account', staffForm(a), 'Save changes', async () => {
        const body = readStaffForm();
        body.id = id;
        body.is_active = document.getElementById('f-active').checked ? 1 : 0;
        if (!body.name || !body.username || !body.email) throw new Error('Please fill in all fields.');
        await api('admin_attendant_update', { method: 'POST', body });
        showToast('Account updated.', 'success');
        await loadStaff();
    });
}

function randomPassword() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
    const buf = new Uint32Array(12);
    crypto.getRandomValues(buf);
    return Array.from(buf, n => chars[n % chars.length]).join('');
}

function resetPassword(id) {
    const a = staff.find(x => x.id === id);
    if (!a) return;
    openModal('Reset password', `
        <p class="muted" style="margin:6px 0 4px;">New password for <strong>${esc(a.name)}</strong> (${esc(a.username)}).</p>
        <label class="flabel" for="f-pass1">New password (at least 8 characters)</label>
        <input id="f-pass1" type="text" class="field" autocomplete="off">
        <button type="button" class="btn-sm" id="gen-pass" style="margin-top:10px;"><i class="fas fa-wand-magic-sparkles"></i> Generate a strong password</button>
        <p class="muted" style="margin-top:12px;font-size:13px;">Write it down and share it with the staff member privately. It cannot be shown again.</p>`,
        'Change password', async () => {
            const pw = document.getElementById('f-pass1').value;
            if (pw.length < 8) throw new Error('Password must be at least 8 characters.');
            await api('admin_attendant_password', { method: 'POST', body: { id, new_password: pw } });
            showToast('Password changed.', 'success');
            await loadStaff();
        });
    document.getElementById('gen-pass').onclick = () => { document.getElementById('f-pass1').value = randomPassword(); };
}

/* ---------- pricing ---------- */

async function loadPrice() {
    try {
        const d = await api('price_get');
        document.getElementById('price-now').textContent = peso(d.price_per_kg) + ' / kg';
        document.getElementById('price-input').value = d.price_per_kg;
        const h = d.history || [];
        document.getElementById('price-history').innerHTML = h.length
            ? h.map(r => `
                <div class="check-row">
                    <div style="flex:1;"><strong>${esc(peso(r.price))}</strong> per kg
                        <div class="muted" style="font-size:13px;">by ${esc(r.changed_by || '—')}</div></div>
                    <div class="muted" style="font-size:13px;white-space:nowrap;">${esc(formatTime(r.changed_at))}</div>
                </div>`).join('')
            : '<div class="muted">No changes recorded yet.</div>';
    } catch (err) {
        showToast(err.message, 'error');
    }
}

async function savePrice() {
    const val = parseFloat(document.getElementById('price-input').value);
    if (!(val >= 1)) { showToast('Enter a price of at least ₱1.', 'error'); return; }
    if (!confirm(`Change the price to ${peso(val)} per kilo for all new orders?`)) return;
    const btn = document.getElementById('price-save');
    btn.disabled = true;
    try {
        await api('price_set', { method: 'POST', body: { price: val } });
        showToast('Price updated.', 'success');
        await loadPrice();
    } catch (err) {
        showToast(err.message, 'error');
    } finally {
        btn.disabled = false;
    }
}

/* ---------- troubleshooting ---------- */

async function runDiagnose() {
    const identity = document.getElementById('diag-input').value.trim();
    const out = document.getElementById('diag-result');
    if (!identity) { showToast('Enter the staff email or username.', 'error'); return; }
    out.innerHTML = '<div class="muted">Checking…</div>';
    try {
        const r = await api('admin_diagnose', { method: 'POST', body: { identity } });
        const icon = { ok: 'fa-check', warn: 'fa-exclamation', fail: 'fa-xmark' };
        out.innerHTML = `
            <div style="font-weight:700;color:#1b1f3b;margin-bottom:8px;">${esc(r.summary)}</div>
            ${r.checks.map(c => `
                <div class="check-row">
                    <div class="check-ico ${c.status}"><i class="fas ${icon[c.status]}"></i></div>
                    <div><strong>${esc(c.label)}</strong><div class="muted" style="font-size:14px;">${esc(c.detail)}</div></div>
                </div>`).join('')}
            ${r.account_id ? `
                <div class="cell-actions" style="margin-top:16px;">
                    <button type="button" class="btn-sm" data-edit="${r.account_id}"><i class="fas fa-pen"></i> Edit account</button>
                    <button type="button" class="btn-sm" data-pass="${r.account_id}"><i class="fas fa-key"></i> Reset password</button>
                </div>` : ''}`;
    } catch (err) {
        out.innerHTML = `<div style="color:#b83232;">${esc(err.message)}</div>`;
    }
}

/* ---------- init ---------- */

document.addEventListener('DOMContentLoaded', async () => {
    applyUserBadge();

    me = await requireRole('attendant');
    if (!me) return;
    if (!me.is_super) { window.location.replace('Adashboard.html'); return; }

    document.querySelectorAll('.tab').forEach(t => t.addEventListener('click', () => showTab(t.dataset.tab)));
    document.getElementById('btn-add-staff').addEventListener('click', addStaff);
    document.getElementById('m-cancel').addEventListener('click', closeModal);
    document.getElementById('price-save').addEventListener('click', savePrice);
    document.getElementById('diag-run').addEventListener('click', runDiagnose);
    document.getElementById('diag-input').addEventListener('keydown', e => { if (e.key === 'Enter') runDiagnose(); });

    document.addEventListener('click', async e => {
        const ed = e.target.closest('button[data-edit]');
        const pw = e.target.closest('button[data-pass]');
        if (!ed && !pw) return;
        if (!staff.length) await loadStaff();
        if (ed) editStaff(Number(ed.dataset.edit));
        else resetPassword(Number(pw.dataset.pass));
    });

    await loadStaff();
});