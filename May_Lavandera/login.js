/* ============================================================
   LOGIN + SIGNUP
   ============================================================ */

function switchAuthView(view) {
    const loginView  = document.getElementById('auth-view-login');
    const signupView = document.getElementById('auth-view-signup');
    const loginCopy  = document.getElementById('brand-copy-login');
    const signupCopy = document.getElementById('brand-copy-signup');
    if (!loginView || !signupView) return;

    if (view === 'signup') {
        loginView.style.display  = 'none';
        signupView.style.display = '';
        if (loginCopy)  loginCopy.style.display  = 'none';
        if (signupCopy) signupCopy.style.display = '';
    } else {
        signupView.style.display = 'none';
        loginView.style.display  = '';
        if (signupCopy) signupCopy.style.display = 'none';
        if (loginCopy)  loginCopy.style.display  = '';
    }
}

async function handleLogin(event) {
    event.preventDefault();
    const identity = document.getElementById('login-identity').value.trim();
    const password = document.getElementById('login-password').value;

    if (!identity || !password) {
        showToast('Please enter your email/username and password.', 'error');
        return;
    }

    try {
        sessionStorage.clear();

        // We are fetching manually here so we don't rely on api_client.js stripping "data"
        const res = await fetch('api.php?action=login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ identity, password })
        });
        
        const json = await res.json();
        
        if (!res.ok) {
            throw new Error(json.error || 'Login failed');
        }

        const user = json.data; // The user object is inside 'data'

        if (!user || !user.token) {
            console.error("Server response:", json);
            throw new Error('The server did not return a session token. Check the Console.');
        }

        setTabToken(user.token);
        sessionStorage.setItem('ml_user_name', user.name || 'Admin');
        sessionStorage.setItem('ml_user_role', user.role || 'attendant');

        const firstName = user.name ? (Number(user.is_super) ? user.name : user.name.split(' ')[0]) : 'Admin';
        showToast(`Welcome back, ${firstName}!`, 'success');

        setTimeout(() => {
            if (user.role === 'attendant') {
                window.location.href = Number(user.is_super) ? 'Sdashboard.html' : 'Adashboard.html';
            } else {
                window.location.href = 'Cdashboard.html';
            }
        }, 800);
        
    } catch (err) {
        showToast(err.message, 'error');
    }
}

async function handleSignup(event) {
    event.preventDefault();
    const form = event.target;
    const name            = form.fullname.value.trim();
    const username        = form.username.value.trim().toLowerCase();
    const email           = form.email.value.trim().toLowerCase();
    const phone           = form.phone.value.trim();
    const password        = form.password.value;
    const confirmPassword = form.confirm.value;

    if (!name || !username || !email || !phone) {
        showToast('Please fill out all fields.', 'error');
        return;
    }
    if (password !== confirmPassword) {
        showToast('Passwords do not match.', 'error');
        return;
    }

    try {
        await api('signup', { method: 'POST', body: { name, username, email, phone, password } });
        showToast('Account created! Please sign in.', 'success');
        form.reset();
        setTimeout(() => switchAuthView('login'), 700);
    } catch (err) {
        showToast(err.message, 'error');
    }
}

/* ---------- Forgot password ---------- */
function openForgotPasswordModal() {
    const m = document.getElementById('forgot-modal');
    if (!m) return;
    const id = document.getElementById('login-identity');
    const form = m.querySelector('form');
    if (form && id && id.value.trim()) form.identity.value = id.value.trim();
    m.classList.add('active');
}

function closeForgotPasswordModal() {
    const m = document.getElementById('forgot-modal');
    if (m) m.classList.remove('active');
}

async function handleForgotReset(event) {
    event.preventDefault();
    const form = event.target;
    const identity = form.identity.value.trim();
    const phone    = form.phone.value.trim();
    const password = form.password.value;
    const confirm  = form.confirm.value;

    if (!identity || !phone) { showToast('Enter your email/username and phone number.', 'error'); return; }
    if (password.length < 6) { showToast('Password must be at least 6 characters.', 'error'); return; }
    if (password !== confirm) { showToast('Passwords do not match.', 'error'); return; }

    try {
        await api('forgot_reset', { method: 'POST', body: { identity, phone, new_password: password } });
        showToast('Password reset! You can now sign in.', 'success');
        form.reset();
        closeForgotPasswordModal();
    } catch (err) {
        showToast(err.message, 'error');
    }
}

document.addEventListener('keydown', e => { if (e.key === 'Escape') closeForgotPasswordModal(); });
document.addEventListener('click', e => {
    const m = document.getElementById('forgot-modal');
    if (m && e.target === m) closeForgotPasswordModal();
});

/* ---------- Show / hide password ---------- */
(function setupPasswordToggles() {
    const style = document.createElement('style');
    style.textContent = `
        .pw-toggle { background:none; border:none; cursor:pointer; color:#8b93a7;
                     font-size:16px; padding:4px 6px; margin-left:8px; display:flex; align-items:center; }
        .pw-toggle:hover { color:#0e9aa7; }`;
    document.head.appendChild(style);

    document.querySelectorAll('input[type="password"]').forEach(input => {
        if (input.style.display === 'none' || input.tabIndex === -1) return;

        const wrap = input.closest('.input-with-icon');
        if (!wrap) return;

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'pw-toggle';
        btn.setAttribute('aria-label', 'Show password');
        btn.innerHTML = '<i class="fas fa-eye"></i>';

        btn.addEventListener('click', () => {
            const show = input.type === 'password';
            input.type = show ? 'text' : 'password';
            btn.innerHTML = `<i class="fas ${show ? 'fa-eye-slash' : 'fa-eye'}"></i>`;
            btn.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
            input.focus();
        });

        wrap.appendChild(btn);
    });
})();