/* ============================================================
   CUSTOMER PROFILE
   ============================================================ */

let currentUser = null;
let profileData = null;

async function loadProfile() {
    const [customer, orders] = await Promise.all([
        api('customer_me'),
        api('order_list')
    ]);
    profileData = customer;
    profileData._orders = orders;
}

function renderProfile() {
    if (!profileData) return;

    const initials = (profileData.name || 'U').split(' ').map(p => p[0]).slice(0, 2).join('').toUpperCase();
    document.getElementById('profile-avatar').textContent = initials;
    document.getElementById('profile-name').textContent   = profileData.name || '—';
    document.getElementById('profile-email').textContent  = profileData.email || '—';

    const orders  = profileData._orders || [];
    const totalKg = orders.reduce((s, o) => s + (o.weight || 0), 0);
    const claimed = orders.filter(o => o.status === 'Claimed').length;

    document.getElementById('stat-orders').textContent  = orders.length;
    document.getElementById('stat-kg').textContent      = totalKg.toFixed(1);
    document.getElementById('stat-claimed').textContent = claimed;

    document.getElementById('profile-joined').textContent = formatDate(profileData.created_at);

    document.getElementById('input-name').value     = profileData.name || '';
    document.getElementById('input-username').value = profileData.username || '';
    document.getElementById('input-email').value    = profileData.email || '';
    document.getElementById('input-phone').value    = profileData.phone || '';
    document.getElementById('input-address').value  = profileData.address || '';
}

async function saveProfile(event) {
    event.preventDefault();
    const name     = document.getElementById('input-name').value.trim();
    const username = document.getElementById('input-username').value.trim().toLowerCase();
    const phone    = document.getElementById('input-phone').value.trim();
    const address  = document.getElementById('input-address').value.trim();

    if (!name)  { showToast('Please enter your full name.', 'error'); return; }
    if (!phone) { showToast('Please enter your phone number.', 'error'); return; }

    if (username && !/^[a-z0-9._-]{3,20}$/.test(username)) {
        showToast('Username must be 3–20 characters (letters, numbers, . _ -).', 'error');
        return;
    }
    if (username === 'admin') {
        showToast('That username is reserved.', 'error');
        return;
    }

    try {
        const updated = await api('customer_update', {
            method: 'POST',
            body: { name, username, phone, address }
        });
        currentUser = updated;
        showToast('Profile updated successfully!', 'success');
        await loadProfile();
        renderProfile();
    } catch (err) {
        showToast(err.message, 'error');
    }
}

async function changePassword(event) {
    event.preventDefault();
    const currentPass = document.getElementById('input-current-pass').value;
    const newPass     = document.getElementById('input-new-pass').value;
    const confirmPass = document.getElementById('input-confirm-pass').value;

    if (newPass.length < 6) { showToast('New password must be at least 6 characters.', 'error'); return; }
    if (newPass !== confirmPass) { showToast('New passwords do not match.', 'error'); return; }

    try {
        await api('customer_password', {
            method: 'POST',
            body: { current_password: currentPass, new_password: newPass }
        });
        showToast('Password updated successfully!', 'success');
        document.getElementById('input-current-pass').value = '';
        document.getElementById('input-new-pass').value = '';
        document.getElementById('input-confirm-pass').value = '';
    } catch (err) {
        showToast(err.message, 'error');
    }
}

document.addEventListener('DOMContentLoaded', async () => {
    currentUser = await requireRole('customer');
    if (!currentUser) return;
    console.log('Customer Profile ready.');
    try {
        await loadProfile();
        renderProfile();
    } catch (err) {
        showToast('Failed to load profile: ' + err.message, 'error');
    }
});