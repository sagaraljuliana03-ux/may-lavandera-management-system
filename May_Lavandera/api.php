<?php
/**
 * ============================================================
 *  MAY LAVANDERA — COMPLETE PHP BACKEND (single file)
 *  File: api.php
 *  Usage: All frontend JS calls go to api.php?action=...
 * ============================================================
 */

declare(strict_types=1);

/* ------------------------------------------------------------
 * CONFIG
 * ------------------------------------------------------------ */
define('DB_HOST', '127.0.0.1');
define('DB_NAME', 'may_lavandera');
define('DB_USER', 'root');
define('DB_PASS', '');

require_once __DIR__ . '/notify.php';

/* Order status flow */
define('FLOW', ['Received','Washing','Drying','Ready','Claimed']);

/* Pricing: pesos per kilo. The live rate is stored in the `settings` table
 * (editable by the super admin). This is only the fallback. */
define('DEFAULT_PRICE_PER_KG', 80);

/* Day boundaries in reports must follow the shop's local time */
date_default_timezone_set('Asia/Manila');

/* ------------------------------------------------------------
 * BOOTSTRAP
 * ------------------------------------------------------------ */
if (session_status() === PHP_SESSION_NONE) {
    session_start();
}
header('Content-Type: application/json; charset=utf-8');
header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Methods: GET, POST, PUT, DELETE, OPTIONS');
header('Access-Control-Allow-Headers: Content-Type, X-Tab-Token');

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(204);
    exit;
}

/* ------------------------------------------------------------
 * DATABASE
 * ------------------------------------------------------------ */
function db(): PDO
{
    static $pdo = null;
    if ($pdo === null) {
        $dsn = 'mysql:host=' . DB_HOST . ';dbname=' . DB_NAME . ';charset=utf8mb4';
        try {
            $pdo = new PDO($dsn, DB_USER, DB_PASS, [
                PDO::ATTR_ERRMODE            => PDO::ERRMODE_EXCEPTION,
                PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
                PDO::ATTR_EMULATE_PREPARES   => false,
            ]);
        } catch (PDOException $e) {
            respond(['error' => 'Database connection failed: ' . $e->getMessage()], 500);
        }
    }
    return $pdo;
}

/* ------------------------------------------------------------
 * HELPERS
 * ------------------------------------------------------------ */
function json_in(): array
{
    $raw = file_get_contents('php://input');
    return $raw ? (json_decode($raw, true) ?? []) : [];
}

function respond($data, int $code = 200): void
{
    http_response_code($code);
    $body = json_encode($data, JSON_UNESCAPED_UNICODE);

    if ($code >= 400) {
        outbox_clear();                 // the action failed: send no emails/SMS
        echo $body;
        exit;
    }

    // Answer the browser first, then send the queued email/SMS
    ignore_user_abort(true);
    header('Content-Length: ' . strlen($body));
    header('Connection: close');
    echo $body;
    while (ob_get_level() > 0) ob_end_flush();
    flush();
    outbox_flush();
    exit;
}

function fail(string $msg, int $code = 400): void
{
    respond(['error' => $msg], $code);
}

function ok($data = null, string $msg = 'OK'): void
{
    respond(['ok' => true, 'message' => $msg, 'data' => $data]);
}

/* Each browser tab has its own login: the page sends a per-tab token in the
 * X-Tab-Token header and the server keeps one user per token. */
function tab_token(): ?string
{
    $t = $_SERVER['HTTP_X_TAB_TOKEN'] ?? '';
    return preg_match('/^[a-f0-9]{32}$/', $t) ? $t : null;
}

function user(): ?array
{
    $t = tab_token();
    return $t ? ($_SESSION['users'][$t] ?? null) : null;
}

function login_user(array $u): array
{
    $t = bin2hex(random_bytes(16));
    if (!isset($_SESSION['users']) || !is_array($_SESSION['users'])) $_SESSION['users'] = [];
    $_SESSION['users'][$t] = $u;
    if (count($_SESSION['users']) > 30) {
        $_SESSION['users'] = array_slice($_SESSION['users'], -30, null, true);
    }
    return $u + ['token' => $t];
}

function require_auth(?string $role = null): array
{
    $u = user();
    if (!$u) fail('Not authenticated', 401);
    if ($role && $u['role'] !== $role) fail('Forbidden', 403);
    return $u;
}

function check_password(string $plain, ?string $stored): bool
{
    if ($stored === null || $stored === '') return false;
    $isBcrypt = (strlen($stored) >= 4
        && $stored[0] === '$'
        && in_array(substr($stored, 0, 4), ['$2y$', '$2a$', '$2b$'], true));
    if ($isBcrypt) {
        return password_verify($plain, $stored);
    }
    return hash_equals($stored, $plain);
}

function generate_order_id(): string
{
    $pdo = db();
    do {
        $id = 'ORD-' . random_int(40000, 49999);
        $s = $pdo->prepare('SELECT 1 FROM orders WHERE id = ? LIMIT 1');
        $s->execute([$id]);
    } while ($s->fetchColumn());
    return $id;
}

function log_notification(
    int $customerId, string $customerEmail, ?string $orderId,
    string $channel, string $recipient, ?string $subject, string $message
): void {
    $pdo = db();
    $id = 'N-' . time() . '-' . random_int(100, 999);
    $pdo->prepare(
        "INSERT INTO notifications
         (id, customer_id, customer_email, order_id, channel, recipient, subject, message)
         VALUES (?,?,?,?,?,?,?,?)"
    )->execute([$id, $customerId, $customerEmail, $orderId, $channel, $recipient, $subject, $message]);
}


/* ------------------------------------------------------------
 * PRICING, SUPER ADMIN, POS HELPERS
 * ------------------------------------------------------------ */
function price_per_kg(): float
{
    static $cached = null;
    if ($cached !== null) return $cached;
    try {
        $v = db()->query("SELECT setting_value FROM settings WHERE setting_key='price_per_kg'")->fetchColumn();
        $cached = ($v !== false && is_numeric($v) && (float)$v > 0) ? (float)$v : (float)DEFAULT_PRICE_PER_KG;
    } catch (Throwable $e) {
        $cached = (float)DEFAULT_PRICE_PER_KG;
    }
    return $cached;
}

/* Super admin = an attendant with is_super=1. Checked against the database
 * every time, so deactivating or demoting takes effect immediately. */
function require_super(): array
{
    $u = require_auth('attendant');
    $st = db()->prepare("SELECT is_super, is_active FROM attendants WHERE id=?");
    $st->execute([$u['id']]);
    $r = $st->fetch();
    if (!$r || !(int)$r['is_active'] || !(int)$r['is_super']) fail('Super admin access only', 403);
    return $u;
}

/* Inserts an order (caller manages the transaction). The price is frozen on
 * the order, so changing the rate later never rewrites old sales. */
function insert_order(PDO $pdo, array $cust, string $service, float $weight, int $items, string $notes, string $source): array
{
    $id     = generate_order_id();
    $now    = date('Y-m-d H:i:s');
    $rate   = price_per_kg();
    $amount = round($weight * $rate, 2);

    $pdo->prepare(
        "INSERT INTO orders
         (id, customer_id, customer_name, customer_email, customer_phone,
          service, weight_kg, items, notes, status, source, received_at, price_per_kg, amount)
         VALUES (?,?,?,?,?,?,?,?,?, 'Received', ?, ?, ?, ?)"
    )->execute([
        $id, (int)$cust['id'], $cust['name'], $cust['email'], $cust['phone'],
        $service, $weight, $items, $notes !== '' ? $notes : null, $source, $now, $rate, $amount,
    ]);
    $pdo->prepare(
        "INSERT INTO order_status_history (order_id, status, changed_at) VALUES (?, 'Received', ?)"
    )->execute([$id, $now]);

    // Customer notice: website + email + SMS (queued, sent after the response)
    try {
        [$subj, $msg, $sms] = order_notice('Received', [
            'id' => $id, 'customer_name' => $cust['name'], 'service' => $service,
            'weight_kg' => $weight, 'amount' => $amount,
        ]);
        notify_customer((int)$cust['id'], $id, $subj, $msg, $sms);
    } catch (Throwable $e) { notify_log('notify failed: ' . $e->getMessage()); }

    return ['id' => $id, 'amount' => $amount, 'rate' => $rate];
}

function order_balance(PDO $pdo, array $o): array
{
    $rate   = ($o['price_per_kg'] ?? null) !== null ? (float)$o['price_per_kg'] : price_per_kg();
    $amount = ($o['amount'] ?? null) !== null ? (float)$o['amount'] : round((float)$o['weight_kg'] * $rate, 2);
    $p = $pdo->prepare("SELECT COALESCE(SUM(amount),0) FROM payments WHERE order_id=?");
    $p->execute([$o['id']]);
    $paid = (float)$p->fetchColumn();
    return ['rate' => $rate, 'amount' => $amount, 'paid' => $paid, 'balance' => round($amount - $paid, 2)];
}

/* Records a full payment of the order's balance (caller manages the transaction) */
function insert_payment(PDO $pdo, array $o, array $u, string $method, float $tendered, string $reference): array
{
    if (!in_array($method, ['Cash', 'GCash', 'Card'], true)) fail('Choose a payment method.');
    $b = order_balance($pdo, $o);
    if ($b['balance'] <= 0) fail('This order is already paid.', 409);
    $due = $b['balance'];

    if ($method === 'Cash') {
        if ($tendered + 0.001 < $due) fail('Cash received is less than the amount due.');
        $change = round($tendered - $due, 2);
    } else {
        if ($reference === '') fail($method === 'GCash' ? 'Enter the GCash reference number.' : 'Enter the card approval number.');
        $tendered = $due;
        $change = 0.0;
    }

    do {
        $id = 'P-' . date('ymd') . '-' . random_int(1000, 9999);
        $c = $pdo->prepare("SELECT 1 FROM payments WHERE id=?");
        $c->execute([$id]);
    } while ($c->fetchColumn());

    $now = date('Y-m-d H:i:s');
    $pdo->prepare(
        "INSERT INTO payments (id, order_id, amount, method, tendered, change_amount, reference, cashier_id, cashier_name, paid_at)
         VALUES (?,?,?,?,?,?,?,?,?,?)"
    )->execute([$id, $o['id'], $due, $method, $tendered, $change, $reference !== '' ? $reference : null, (int)$u['id'], $u['name'], $now]);

    return [
        'id' => $id, 'order_id' => $o['id'], 'amount' => $due, 'method' => $method,
        'tendered' => $tendered, 'change_amount' => $change, 'reference' => $reference !== '' ? $reference : null,
        'cashier_name' => $u['name'], 'paid_at' => $now,
    ];
}

function build_receipt(PDO $pdo, array $p): array
{
    $q = $pdo->prepare("SELECT customer_name, service, weight_kg, items, price_per_kg FROM orders WHERE id=?");
    $q->execute([$p['order_id']]);
    $ord = $q->fetch() ?: [];
    $rate = ($ord['price_per_kg'] ?? null) !== null ? (float)$ord['price_per_kg'] : price_per_kg();
    return [
        'id'            => $p['id'],
        'order_id'      => $p['order_id'],
        'customer_name' => $ord['customer_name'] ?? '',
        'service'       => $ord['service'] ?? '',
        'weight_kg'     => (float)($ord['weight_kg'] ?? 0),
        'items'         => (int)($ord['items'] ?? 0),
        'rate'          => $rate,
        'total'         => (float)$p['amount'],
        'method'        => $p['method'],
        'tendered'      => (float)$p['tendered'],
        'change'        => (float)$p['change_amount'],
        'reference'     => $p['reference'],
        'cashier'       => $p['cashier_name'],
        'paid_at'       => $p['paid_at'],
    ];
}

/* ------------------------------------------------------------
 * ROUTER
 * ------------------------------------------------------------ */
$action = $_GET['action'] ?? $_POST['action'] ?? '';
$method = $_SERVER['REQUEST_METHOD'];
$pdo    = db();

/* ============================================================
 *  AUTH
 * ============================================================ */
if ($action === 'login' && $method === 'POST') {
    $in = json_in();
    $identity = trim($in['identity'] ?? '');
    $password = (string)($in['password'] ?? '');
    if ($identity === '' || $password === '') fail('Missing credentials');

    // Staff accounts are checked first
    $stmt = $pdo->prepare(
        "SELECT * FROM attendants WHERE LOWER(email)=LOWER(?) OR LOWER(username)=LOWER(?) LIMIT 1"
    );
    $stmt->execute([$identity, $identity]);
    $attendantRow = $stmt->fetch();

    if ($attendantRow) {
        if (!check_password($password, $attendantRow['password_hash'])) {
            fail('Incorrect password for staff account.', 401);
        }
        if (!(int)($attendantRow['is_active'] ?? 1)) {
            fail('This staff account has been deactivated. Please contact the super admin.', 403);
        }
        $sessionUser = [
            'role'     => 'attendant',
            'id'       => (int)$attendantRow['id'],
            'email'    => $attendantRow['email'],
            'username' => $attendantRow['username'],
            'name'     => $attendantRow['name'],
            'is_super' => (int)($attendantRow['is_super'] ?? 0),
        ];
        ok(login_user($sessionUser), 'Welcome back, attendant!');
    }

    // Then customers
    $stmt = $pdo->prepare(
        "SELECT * FROM customers WHERE LOWER(email)=LOWER(?) OR LOWER(username)=LOWER(?) LIMIT 1"
    );
    $stmt->execute([$identity, $identity]);
    $customerRow = $stmt->fetch();

    if ($customerRow) {
        if (check_password($password, $customerRow['password_hash'])) {
            $sessionUser = [
                'role'     => 'customer',
                'id'       => (int)$customerRow['id'],
                'email'    => $customerRow['email'],
                'username' => $customerRow['username'],
                'name'     => $customerRow['name'],
                'phone'    => $customerRow['phone'],
            ];
            ok(login_user($sessionUser), 'Welcome back!');
        }
        fail('Incorrect password for customer account.', 401);
    }

    fail('No account found with that email or username.', 404);
}

if ($action === 'signup' && $method === 'POST') {
    $in = json_in();
    $name     = trim($in['name'] ?? '');
    $username = strtolower(trim($in['username'] ?? ''));
    $email    = strtolower(trim($in['email'] ?? ''));
    $phone    = trim($in['phone'] ?? '');
    $password = (string)($in['password'] ?? '');

    if (!$name || !$username || !$email || !$phone || !$password) fail('All fields required');
    if (!preg_match('/^[a-z0-9._-]{3,20}$/', $username)) fail('Invalid username');
    if (!filter_var($email, FILTER_VALIDATE_EMAIL)) fail('Invalid email');
    if (strlen($password) < 6) fail('Password too short');
    if ($username === 'admin') fail('Username reserved');

    $chk = $pdo->prepare("SELECT 1 FROM customers WHERE email=? OR username=?");
    $chk->execute([$email, $username]);
    if ($chk->fetch()) fail('Email or username taken', 409);

    $pdo->prepare(
        "INSERT INTO customers (name, username, email, phone, password_hash) VALUES (?,?,?,?,?)"
    )->execute([$name, $username, $email, $phone, password_hash($password, PASSWORD_BCRYPT)]);

    ok(null, 'Account created! Please sign in.');
}

if ($action === 'logout') {
    $t = tab_token();
    if ($t) unset($_SESSION['users'][$t]);   // only this tab is logged out
    ok(null, 'Logged out.');
}

if ($action === 'me') {
    ok(user());
}

/* Customers can reset their own password by proving they know the phone
 * number on the account. (The old version let anyone reset any customer.) */
if ($action === 'forgot_reset' && $method === 'POST') {
    $in = json_in();
    $identity = trim($in['identity'] ?? '');
    $phone    = preg_replace('/\D+/', '', (string)($in['phone'] ?? ''));
    $new      = (string)($in['new_password'] ?? '');

    if ($identity === '' || $phone === '') fail('Enter your email or username and the phone number on your account.');
    if (strlen($new) < 6) fail('New password must be at least 6 characters.');

    $stmt = $pdo->prepare(
        "SELECT id, phone FROM customers WHERE LOWER(email)=LOWER(?) OR LOWER(username)=LOWER(?) LIMIT 1"
    );
    $stmt->execute([$identity, $identity]);
    $c = $stmt->fetch();

    // compare the last 10 digits so +63 9xx and 09xx both match
    $stored = $c ? preg_replace('/\D+/', '', (string)($c['phone'] ?? '')) : '';
    if (!$c || $stored === '' || !hash_equals(substr($stored, -10), substr($phone, -10))) {
        fail('We could not verify those details. Check your email/username and phone number.', 403);
    }

    $pdo->prepare("UPDATE customers SET password_hash=? WHERE id=?")
        ->execute([password_hash($new, PASSWORD_BCRYPT), (int)$c['id']]);
    ok(null, 'Password reset successfully! You can now sign in.');
}

/* ============================================================
 *  CUSTOMERS
 * ============================================================ */
if ($action === 'customer_create' && $method === 'POST') {
    require_auth('attendant');
    $in = json_in();
    $name     = trim($in['name'] ?? '');
    $username = strtolower(trim($in['username'] ?? ''));
    $email    = strtolower(trim($in['email'] ?? ''));
    $phone    = trim($in['phone'] ?? '');
    $address  = trim($in['address'] ?? '');

    if (!$name || !$username || !$email || !$phone || !$address) fail('All fields required');
    if (!preg_match('/^[a-z0-9._-]{3,20}$/', $username)) fail('Invalid username');
    if (!filter_var($email, FILTER_VALIDATE_EMAIL)) fail('Invalid email');

    $chk = $pdo->prepare("SELECT 1 FROM customers WHERE email=? OR username=?");
    $chk->execute([$email, $username]);
    if ($chk->fetch()) fail('Email or username taken', 409);

    $pdo->prepare(
        "INSERT INTO customers (name, username, email, phone, address, password_hash, is_walk_in)
         VALUES (?,?,?,?,?,?,1)"
    )->execute([$name, $username, $email, $phone, $address,
                password_hash(bin2hex(random_bytes(16)), PASSWORD_BCRYPT)]);   // unguessable; they can set one via Forgot password

    ok(['id' => (int)$pdo->lastInsertId()], 'Customer saved successfully!');
}

if ($action === 'customer_list' && $method === 'GET') {
    require_auth('attendant');
    $q = trim($_GET['q'] ?? '');
    if ($q !== '') {
        $like = "%$q%";
        $stmt = $pdo->prepare(
            "SELECT id, name, username, email, phone, address, is_walk_in, created_at
             FROM customers WHERE name LIKE ? OR email LIKE ? OR phone LIKE ? ORDER BY name"
        );
        $stmt->execute([$like, $like, $like]);
    } else {
        $stmt = $pdo->query(
            "SELECT id, name, username, email, phone, address, is_walk_in, created_at
             FROM customers ORDER BY name"
        );
    }
    ok($stmt->fetchAll());
}

if ($action === 'customer_me' && $method === 'GET') {
    $u = require_auth('customer');
    $stmt = $pdo->prepare("SELECT * FROM customers WHERE id=?");
    $stmt->execute([$u['id']]);
    $c = $stmt->fetch();
    if (!$c) fail('Not found', 404);
    unset($c['password_hash']);
    ok($c);
}

if ($action === 'customer_update' && $method === 'POST') {
    $u = require_auth('customer');
    $in = json_in();
    $name     = trim($in['name'] ?? '');
    $username = strtolower(trim($in['username'] ?? ''));
    $phone    = trim($in['phone'] ?? '');
    $address  = trim($in['address'] ?? '');

    if (!$name || !$phone) fail('Name and phone required');
    if ($username && !preg_match('/^[a-z0-9._-]{3,20}$/', $username)) fail('Invalid username');

    if ($username) {
        $chk = $pdo->prepare("SELECT 1 FROM customers WHERE username=? AND id<>?");
        $chk->execute([$username, $u['id']]);
        if ($chk->fetch()) fail('Username taken', 409);
    }

    $pdo->prepare(
        "UPDATE customers SET name=?, username=COALESCE(NULLIF(?,''), username), phone=?, address=? WHERE id=?"
    )->execute([$name, $username, $phone, $address, $u['id']]);

    $t = tab_token();
    if ($t && isset($_SESSION['users'][$t])) {
        $_SESSION['users'][$t]['name']  = $name;
        $_SESSION['users'][$t]['phone'] = $phone;
    }
    ok(user(), 'Profile updated successfully!');
}

if ($action === 'customer_password' && $method === 'POST') {
    $u = require_auth('customer');
    $in = json_in();
    $cur = (string)($in['current_password'] ?? '');
    $new = (string)($in['new_password'] ?? '');

    $stmt = $pdo->prepare("SELECT password_hash FROM customers WHERE id=?");
    $stmt->execute([$u['id']]);
    $row = $stmt->fetch();
    if (!$row || !check_password($cur, $row['password_hash'])) fail('Current password wrong', 401);
    if (strlen($new) < 6) fail('New password too short');

    $pdo->prepare("UPDATE customers SET password_hash=? WHERE id=?")
        ->execute([password_hash($new, PASSWORD_BCRYPT), $u['id']]);
    ok(null, 'Password updated successfully!');
}

/* ============================================================
 *  ORDERS
 * ============================================================ */
function with_history(PDO $pdo, array $o): array
{
    $h = $pdo->prepare("SELECT status, changed_at FROM order_status_history
                        WHERE order_id=? ORDER BY changed_at ASC, id ASC");
    $h->execute([$o['id']]);
    $o['history'] = array_map(fn($r) => [
        'status' => $r['status'], 'at' => $r['changed_at'],
    ], $h->fetchAll());

    $o['customerEmail'] = $o['customer_email'];
    $o['customerPhone'] = $o['customer_phone'];
    $o['customerName']  = $o['customer_name'];
    $o['weight']        = (float)$o['weight_kg'];
    $o['amount']        = round((float)($o['amount'] ?? ((float)$o['weight_kg'] * price_per_kg())), 2);
    try {
        $pp = $pdo->prepare("SELECT COALESCE(SUM(amount),0) FROM payments WHERE order_id=?");
        $pp->execute([$o['id']]);
        $o['paid_amount'] = round((float)$pp->fetchColumn(), 2);
    } catch (Throwable $e) {
        $o['paid_amount'] = 0.0;
    }
    $o['is_paid']       = $o['paid_amount'] + 0.004 >= $o['amount'];
    $o['receivedAt']    = $o['received_at'];
    $o['readyAt']       = $o['ready_at'];
    $o['claimedAt']     = $o['claimed_at'];
    return $o;
}

if ($action === 'order_create' && $method === 'POST') {
    $u = require_auth();
    $in = json_in();

    $email   = $u['role'] === 'customer'
        ? $u['email']
        : strtolower(trim($in['customer_email'] ?? ''));
    $service = (string)($in['service'] ?? 'Wash & Fold');
    $weight  = (float)($in['weight'] ?? 0);
    $items   = (int)($in['items'] ?? 0);
    $notes   = trim($in['notes'] ?? '');

    if (!in_array($service, ['Wash & Fold', 'Wash + Dry'], true)) fail('Choose a valid service.');
    if (!$email) fail('customer_email required');
    if ($weight <= 0 || $weight > 500 || $items <= 0) fail('Invalid weight/items');

    $stmt = $pdo->prepare("SELECT * FROM customers WHERE LOWER(email)=LOWER(?)");
    $stmt->execute([$email]);
    $cust = $stmt->fetch();
    if (!$cust) fail('Customer not found', 404);

    $source = $u['role'] === 'customer' ? 'customer-booking' : 'attendant';

    $pdo->beginTransaction();
    try {
        $made = insert_order($pdo, $cust, $service, $weight, $items, $notes, $source);
        $pdo->commit();
    } catch (Throwable $e) {
        $pdo->rollBack();
        fail('Create failed: ' . $e->getMessage(), 500);
    }

    $id = $made['id'];
    ok(['id' => $id, 'amount' => $made['amount']], "Order $id created!");
}

if ($action === 'order_list' && $method === 'GET') {
    $u = require_auth();
    $q = trim($_GET['q'] ?? '');

    if ($u['role'] === 'customer') {
        $stmt = $pdo->prepare("SELECT * FROM orders WHERE customer_id=? ORDER BY received_at DESC");
        $stmt->execute([$u['id']]);
    } else {
        if ($q !== '') {
            $like = "%$q%";
            $stmt = $pdo->prepare(
                "SELECT * FROM orders
                 WHERE id LIKE ? OR customer_name LIKE ? OR service LIKE ? OR status LIKE ?
                 ORDER BY received_at DESC"
            );
            $stmt->execute([$like, $like, $like, $like]);
        } else {
            $stmt = $pdo->query("SELECT * FROM orders ORDER BY received_at DESC");
        }
    }
    ok(array_map(fn($o) => with_history($pdo, $o), $stmt->fetchAll()));
}

if ($action === 'order_get' && $method === 'GET') {
    $u = require_auth();
    $id = $_GET['id'] ?? '';
    if (!$id) fail('Missing id');

    $stmt = $pdo->prepare("SELECT * FROM orders WHERE id=?");
    $stmt->execute([$id]);
    $o = $stmt->fetch();
    if (!$o) fail('Not found', 404);
    if ($u['role'] === 'customer' && (int)$o['customer_id'] !== $u['id']) fail('Forbidden', 403);
    ok(with_history($pdo, $o));
}

if ($action === 'order_status' && $method === 'POST') {
    $u = require_auth('attendant');
    $in = json_in();
    $id     = $in['id'] ?? '';
    $status = $in['status'] ?? '';

    if (!$id || !in_array($status, FLOW, true)) fail('Invalid input');

    $stmt = $pdo->prepare("SELECT * FROM orders WHERE id=?");
    $stmt->execute([$id]);
    $existing = $stmt->fetch();
    if (!$existing) fail('Order not found', 404);

    $now = date('Y-m-d H:i:s');
    $sql = "UPDATE orders SET status=?";
    $params = [$status];
    if ($status === 'Ready')   { $sql .= ", ready_at=?, claimed_at=NULL"; $params[] = $now; }
    if ($status === 'Claimed') { $sql .= ", claimed_at=?"; $params[] = $now; }
    $sql .= " WHERE id=?";
    $params[] = $id;
    $pdo->prepare($sql)->execute($params);

    $pdo->prepare(
        "INSERT INTO order_status_history (order_id, status, changed_at, changed_by) VALUES (?,?,?,?)"
    )->execute([$id, $status, $now, $u['id']]);

    // Tell the customer about every step (website + email; SMS only for Ready)
    if ($status !== $existing['status'] && !empty($existing['customer_id'])) {
        try {
            [$subj, $msg, $sms] = order_notice($status, $existing);
            notify_customer((int)$existing['customer_id'], $id, $subj, $msg, $sms);
        } catch (Throwable $e) { notify_log('notify failed: ' . $e->getMessage()); }
    }

    ok(null, "Order $id moved to $status");
}

if ($action === 'order_undo' && $method === 'POST') {
    require_auth('attendant');
    $in = json_in();
    $id = $in['id'] ?? '';
    $to = $in['restore_status'] ?? '';
    if (!$id || !in_array($to, FLOW, true)) fail('Invalid input');

    $cnt = $pdo->prepare("SELECT COUNT(*) FROM order_status_history WHERE order_id=?");
    $cnt->execute([$id]);
    if ((int)$cnt->fetchColumn() < 2) fail('Nothing to undo', 409);

    $pdo->beginTransaction();
    try {
        // Delete the most recent history row for this order
        $del = $pdo->prepare(
            "DELETE FROM order_status_history
             WHERE order_id = ?
             ORDER BY changed_at DESC, id DESC
             LIMIT 1"
        );
        $del->execute([$id]);
        if ($del->rowCount() === 0) {
            $pdo->rollBack();
            fail('Nothing to undo', 409);
        }

        // the status to restore is whatever the history now ends with
        $prev = $pdo->prepare("SELECT status FROM order_status_history WHERE order_id=? ORDER BY changed_at DESC, id DESC LIMIT 1");
        $prev->execute([$id]);
        $prevStatus = $prev->fetchColumn();
        if ($prevStatus !== false && in_array($prevStatus, FLOW, true)) $to = $prevStatus;

        $sql = "UPDATE orders SET status=?";
        $params = [$to];
        if ($to !== 'Ready')   $sql .= ", ready_at=NULL";
        if ($to !== 'Claimed') $sql .= ", claimed_at=NULL";
        $sql .= " WHERE id=?";
        $params[] = $id;
        $pdo->prepare($sql)->execute($params);
        $pdo->commit();
    } catch (Throwable $e) {
        $pdo->rollBack();
        fail('Undo failed', 500);
    }
    ok(null, 'Status reverted.');
}

/* ------------------------------------------------------------
 * ORDER CLAIM (customer claims their own Ready order)
 * ------------------------------------------------------------ */
if ($action === 'order_claim' && $method === 'POST') {
    $u = require_auth('customer');
    $in = json_in();
    $id = $in['id'] ?? '';
    if (!$id) fail('Missing id');

    $stmt = $pdo->prepare("SELECT * FROM orders WHERE id=?");
    $stmt->execute([$id]);
    $o = $stmt->fetch();
    if (!$o || (int)$o['customer_id'] !== (int)$u['id']) fail('Order not found', 404);
    if ($o['status'] === 'Claimed') fail('Already claimed', 409);
    if ($o['status'] !== 'Ready')   fail('Order is not ready for pickup yet', 409);

    $now = date('Y-m-d H:i:s');
    $pdo->beginTransaction();
    try {
        $pdo->prepare("UPDATE orders SET status='Claimed', claimed_at=? WHERE id=? AND status='Ready'")
            ->execute([$now, $id]);
        $pdo->prepare("INSERT INTO order_status_history (order_id, status, changed_at) VALUES (?, 'Claimed', ?)")
            ->execute([$id, $now]);
        $pdo->commit();
    } catch (Throwable $e) {
        $pdo->rollBack();
        fail('Claim failed', 500);
    }
    try {
        [$subj, $msg, $sms] = order_notice('Claimed', $o);
        notify_customer((int)$o['customer_id'], $id, $subj, $msg, $sms);
    } catch (Throwable $e) { notify_log('notify failed: ' . $e->getMessage()); }

    ok(null, "Order $id claimed.");
}

if ($action === 'order_stats' && $method === 'GET') {
    require_auth('attendant');
    $stmt = $pdo->query("SELECT status, COUNT(*) n FROM orders GROUP BY status");
    $counts = ['Received'=>0,'Washing'=>0,'Drying'=>0,'Ready'=>0,'Claimed'=>0];
    foreach ($stmt->fetchAll() as $r) $counts[$r['status']] = (int)$r['n'];
    ok($counts);
}

if ($action === 'order_report' && $method === 'GET') {
    require_auth('attendant');
    $days    = (int)($_GET['days'] ?? 7);        // 0 = all time
    $allTime = $days <= 0;
    $days    = min(max($days, 1), 3650);
    $monthly = $allTime || $days > 31;           // long ranges are grouped by month
    $rate    = price_per_kg();

    if ($allTime) {
        $stmt = $pdo->query("SELECT amount, weight_kg, status, received_at FROM orders");
        $since = null;
    } else {
        // calendar days: today plus the previous (days - 1) days, from midnight
        $since = date('Y-m-d 00:00:00', strtotime('-' . ($days - 1) . ' days'));
        $stmt = $pdo->prepare("SELECT amount, weight_kg, status, received_at FROM orders WHERE received_at >= ?");
        $stmt->execute([$since]);
    }
    $orders = $stmt->fetchAll();

    $byStatus = ['Received' => 0, 'Washing' => 0, 'Drying' => 0, 'Ready' => 0, 'Claimed' => 0];
    $rev = 0.0; $claimedRev = 0.0; $kg = 0.0;
    $buckets = [];   // 'Y-m-d' or 'Y-m' => ['amount' => , 'orders' => ]
    $earliest = null;

    foreach ($orders as $o) {
        $amount = $o['amount'] !== null ? (float)$o['amount'] : (float)$o['weight_kg'] * $rate;
        $rev += $amount;
        $kg  += (float)$o['weight_kg'];
        if ($o['status'] === 'Claimed') $claimedRev += $amount;
        if (isset($byStatus[$o['status']])) $byStatus[$o['status']]++;

        $key = substr($o['received_at'], 0, $monthly ? 7 : 10);
        if (!isset($buckets[$key])) $buckets[$key] = ['amount' => 0.0, 'orders' => 0];
        $buckets[$key]['amount'] += $amount;
        $buckets[$key]['orders']++;
        if ($earliest === null || $o['received_at'] < $earliest) $earliest = $o['received_at'];
    }

    // Build a continuous series (empty days/months show as zero)
    $series = [];
    if ($monthly) {
        if ($earliest !== null || !$allTime) {
            $startDate = $allTime ? new DateTimeImmutable(substr($earliest, 0, 7) . '-01')
                                  : new DateTimeImmutable(date('Y-m-01', strtotime($since)));
            $endDate = new DateTimeImmutable(date('Y-m-01'));
            for ($d = $startDate; $d <= $endDate; $d = $d->modify('+1 month')) {
                $k = $d->format('Y-m');
                $series[] = [
                    'key'    => $k,
                    'label'  => $d->format('M y'),
                    'title'  => $d->format('F Y'),
                    'amount' => round($buckets[$k]['amount'] ?? 0, 2),
                    'orders' => $buckets[$k]['orders'] ?? 0,
                ];
            }
        }
    } else {
        $startDate = new DateTimeImmutable(substr($since, 0, 10));
        for ($i = 0; $i < $days; $i++) {
            $d = $startDate->modify("+$i day");
            $k = $d->format('Y-m-d');
            $series[] = [
                'key'    => $k,
                'label'  => $days <= 7 ? $d->format('D') : $d->format('j'),
                'title'  => $d->format('D, M j, Y'),
                'amount' => round($buckets[$k]['amount'] ?? 0, 2),
                'orders' => $buckets[$k]['orders'] ?? 0,
            ];
        }
    }

    $count = count($orders);
    $done  = $byStatus['Ready'] + $byStatus['Claimed'];   // reached Ready or beyond

    // money actually received (POS payments) in the same period
    $collected = 0.0;
    try {
        if ($since === null) {
            $cq = $pdo->query("SELECT COALESCE(SUM(amount),0) FROM payments");
        } else {
            $cq = $pdo->prepare("SELECT COALESCE(SUM(amount),0) FROM payments WHERE paid_at >= ?");
            $cq->execute([$since]);
        }
        $collected = (float)$cq->fetchColumn();
    } catch (Throwable $e) { /* payments table not created yet */ }

    ok([
        'price_per_kg'   => $rate,
        'collected'      => round($collected, 2),
        'net_sales'      => round($rev, 2),
        'claimed_sales'  => round($claimedRev, 2),
        'unclaimed_sales'=> round($rev - $claimedRev, 2),
        'orders'         => $count,
        'total_kg'       => round($kg, 2),
        'avg'            => $count ? round($rev / $count, 2) : 0,
        'ready_rate'     => $count ? round($done / $count * 100) : 0,
        'by_status'      => $byStatus,
        'series'         => $series,
        'series_unit'    => $monthly ? 'month' : 'day',
        'claimed'        => $byStatus['Claimed'],
        'pending'        => $byStatus['Received'] + $byStatus['Washing'] + $byStatus['Drying'],
    ]);
}

/* ============================================================
 *  NOTIFICATIONS
 * ============================================================ */
if ($action === 'notification_send' && $method === 'POST') {
    require_auth('attendant');
    $in = json_in();
    $orderId = $in['order_id'] ?? '';
    $channel = $in['channel'] ?? '';

    if (!in_array($channel, ['email','sms'], true)) fail('Invalid channel');

    $stmt = $pdo->prepare("SELECT * FROM orders WHERE id=?");
    $stmt->execute([$orderId]);
    $o = $stmt->fetch();
    if (!$o) fail('Order not found', 404);

    $to = $channel === 'email' ? $o['customer_email'] : $o['customer_phone'];
    if (!$to) fail("No $channel on file", 422);

    $msg = $channel === 'email'
        ? "Hi {$o['customer_name']},\n\nYour laundry order {$o['id']} is READY for pickup!\n\nMay Lavandera"
        : "May Lavandera: Your order {$o['id']} ({$o['weight_kg']}kg) is READY for pickup!";

    log_notification(
        (int)$o['customer_id'], $o['customer_email'], $o['id'],
        $channel, $to,
        $channel === 'email' ? "Order {$o['id']} ready" : null,
        $msg
    );
    outbox_add($channel === 'email'
        ? ['type' => 'email', 'to' => $to, 'name' => (string)$o['customer_name'], 'subject' => "Order {$o['id']} ready", 'body' => $msg]
        : ['type' => 'sms', 'to' => $to, 'body' => $msg]);

    ok(null, "Notification sent via $channel.");
}

if ($action === 'notification_list' && $method === 'GET') {
    $u = require_auth('customer');
    $stmt = $pdo->prepare(
        "SELECT * FROM notifications WHERE customer_id=? ORDER BY sent_at DESC LIMIT 50"
    );
    $stmt->execute([$u['id']]);
    ok($stmt->fetchAll());
}

if ($action === 'notification_read_all' && $method === 'POST') {
    $u = require_auth('customer');
    $pdo->prepare("UPDATE notifications SET is_read=1 WHERE customer_id=?")->execute([$u['id']]);
    ok(null, 'All marked read.');
}

if ($action === 'notification_delete' && $method === 'POST') {
    $u = require_auth('customer');
    $in = json_in();
    $pdo->prepare("DELETE FROM notifications WHERE id=? AND customer_id=?")
        ->execute([$in['id'] ?? '', $u['id']]);
    ok(null, 'Deleted.');
}

/* ============================================================
 *  LOST ITEMS
 * ============================================================ */
if ($action === 'lost_list' && $method === 'GET') {
    require_auth('attendant');
    $stmt = $pdo->query(
        "SELECT l.*, c.name AS customer_name, c.phone AS customer_phone
           FROM lost_items l
           LEFT JOIN customers c ON c.id = l.customer_id
          ORDER BY l.is_seen ASC, l.reported_at DESC"
    );
    $rows = $stmt->fetchAll();
    foreach ($rows as &$r) {
        $r['photo_list'] = $r['photos'] ? (json_decode($r['photos'], true) ?: []) : [];
    }
    unset($r);
    ok($rows);
}

if ($action === 'lost_resolve' && $method === 'POST') {
    require_auth('attendant');
    $in      = json_in();
    $id      = $in['id'] ?? '';
    $outcome = $in['outcome'] ?? 'found';
    $note    = trim($in['note'] ?? '');
    $comp    = trim($in['compensation'] ?? '');

    if (!$id) fail('ID required');
    if (!in_array($outcome, ['found', 'not_found'], true)) fail('Invalid outcome');
    if ($outcome === 'found' && $note === '')      fail('Please describe where the item was found.');
    if ($outcome === 'not_found' && $comp === '')  fail('Please enter the compensation offered.');

    $cur = $pdo->prepare("SELECT status FROM lost_items WHERE id=?");
    $cur->execute([$id]);
    $row = $cur->fetch();
    if (!$row) fail('Lost item not found', 404);
    if ($row['status'] !== 'Investigating') fail('This case is already resolved.', 409);

    $status = $outcome === 'found' ? 'Found' : 'Not Found';
    $pdo->prepare(
        "UPDATE lost_items
            SET status=?, resolution_note=?, compensation=?, resolved_at=NOW(), is_seen=1
          WHERE id=?"
    )->execute([$status, $note, $outcome === 'not_found' ? $comp : null, $id]);

    // Tell the customer who reported it (best effort: never block the resolve)
    try {
        $q = $pdo->prepare(
            "SELECT l.related_order_id, c.id AS cid, c.email
               FROM lost_items l JOIN customers c ON c.id = l.customer_id
              WHERE l.id = ?"
        );
        $q->execute([$id]);
        if ($r = $q->fetch()) {
            if ($outcome === 'found') {
                $subject = "Lost item $id found";
                $msg = "Good news! Your reported item ($id) has been found and is ready to be claimed at the counter.\n\nWhere it was found: $note\n\nMay Lavandera";
            } else {
                $subject = "Lost item $id update";
                $msg = "We're sorry, we could not find your reported item ($id).\n\nCompensation offered: $comp\n" . ($note !== '' ? "\nNote: $note\n" : '') . "\nPlease visit the counter to arrange this.\n\nMay Lavandera";
            }
            $smsText = $outcome === 'found'
                ? "May Lavandera: Your lost item ($id) was FOUND. Please claim it at the counter."
                : "May Lavandera: Update on your lost item ($id). Please check your account or visit the counter.";
            notify_customer((int)$r['cid'], $r['related_order_id'] ?: null, $subject, $msg, $smsText);
        }
    } catch (Throwable $e) { /* ignore */ }

    ok(null, $outcome === 'found' ? 'Marked as found, ready to claim.' : 'Marked as not found, compensation recorded.');
}

if ($action === 'lost_close' && $method === 'POST') {
    require_auth('attendant');
    $in = json_in();
    $id = $in['id'] ?? '';
    $stmt = $pdo->prepare("UPDATE lost_items SET status='Claimed' WHERE id=? AND status='Found'");
    $stmt->execute([$id]);
    if ($stmt->rowCount() === 0) fail('Only found items can be marked as claimed.', 409);
    ok(null, 'Item marked as claimed.');
}

if ($action === 'lost_create' && $method === 'POST') {
    require_auth('attendant');
    $in = json_in();
    $desc = trim($in['description'] ?? '');
    if (!$desc) fail('Description required');

    $orderId = $in['order_id'] ?? null;
    if ($orderId) {
        $chk = $pdo->prepare("SELECT 1 FROM orders WHERE id=?");
        $chk->execute([$orderId]);
        if (!$chk->fetch()) fail('Related order not found', 404);
    }

    $id = 'LI-' . random_int(1000, 9999);
    $pdo->prepare(
        "INSERT INTO lost_items (id, description, related_order_id) VALUES (?,?,?)"
    )->execute([$id, $desc, $orderId]);
    ok(['id' => $id], 'Lost item logged.');
}

/* ------------------------------------------------------------
 * LOST ITEMS: customer reports + attendant notification
 * ------------------------------------------------------------ */
define('LOST_UPLOAD_DIR', __DIR__ . '/uploads/lost');
define('LOST_UPLOAD_URL', 'uploads/lost');

if ($action === 'lost_report' && $method === 'POST') {
    $u  = require_auth('customer');
    $in = json_in();
    $desc = trim($in['description'] ?? '');
    if ($desc === '') fail('Please describe the missing item.');
    if (mb_strlen($desc) > 1000) fail('Description is too long (max 1000 characters).');

    // Optional related order: must belong to this customer
    $orderId = trim($in['order_id'] ?? '') ?: null;
    if ($orderId) {
        $chk = $pdo->prepare("SELECT 1 FROM orders WHERE id=? AND customer_id=?");
        $chk->execute([$orderId, $u['id']]);
        if (!$chk->fetch()) fail('That order is not on your account.', 404);
    }

    // Optional photos: up to 3 JPEG data URLs (the page resizes them first)
    $photos = is_array($in['photos'] ?? null) ? array_slice($in['photos'], 0, 3) : [];
    $saved = [];
    foreach ($photos as $dataUrl) {
        if (!is_string($dataUrl) || !preg_match('#^data:image/jpeg;base64,([A-Za-z0-9+/=]+)$#', $dataUrl, $m)) {
            fail('Photos must be JPEG images.');
        }
        $bin = base64_decode($m[1], true);
        if ($bin === false || strlen($bin) > 1500000) fail('A photo is too large (max about 1.5 MB).');
        $info = @getimagesizefromstring($bin);
        if (!$info || $info[2] !== IMAGETYPE_JPEG) fail('One of the photos is not a valid image.');

        if (!is_dir(LOST_UPLOAD_DIR) && !mkdir(LOST_UPLOAD_DIR, 0755, true)) fail('Could not save photos.', 500);
        $name = bin2hex(random_bytes(12)) . '.jpg';
        if (file_put_contents(LOST_UPLOAD_DIR . '/' . $name, $bin) === false) fail('Could not save photos.', 500);
        $saved[] = LOST_UPLOAD_URL . '/' . $name;
    }

    $id = 'LI-' . random_int(10000, 99999);
    $pdo->prepare(
        "INSERT INTO lost_items (id, description, related_order_id, customer_id, photos, is_seen)
         VALUES (?,?,?,?,?,0)"
    )->execute([$id, $desc, $orderId, $u['id'], $saved ? json_encode($saved) : null]);

    ok(['id' => $id], 'Report sent. The shop has been notified.');
}

if ($action === 'lost_mine' && $method === 'GET') {
    $u = require_auth('customer');
    $stmt = $pdo->prepare("SELECT * FROM lost_items WHERE customer_id=? ORDER BY reported_at DESC");
    $stmt->execute([$u['id']]);
    $rows = $stmt->fetchAll();
    foreach ($rows as &$r) {
        $r['photo_list'] = $r['photos'] ? (json_decode($r['photos'], true) ?: []) : [];
    }
    unset($r);
    ok($rows);
}

if ($action === 'lost_unseen' && $method === 'GET') {
    require_auth('attendant');
    $n = (int)$pdo->query("SELECT COUNT(*) FROM lost_items WHERE is_seen=0")->fetchColumn();
    ok(['count' => $n]);
}

if ($action === 'lost_mark_seen' && $method === 'POST') {
    require_auth('attendant');
    $in = json_in();
    if (!empty($in['id'])) {
        $pdo->prepare("UPDATE lost_items SET is_seen=1 WHERE id=?")->execute([$in['id']]);
    } else {
        $pdo->exec("UPDATE lost_items SET is_seen=1 WHERE is_seen=0");
    }
    ok(null, 'Marked as seen.');
}

/* ============================================================
 *  PRICING (read: any signed-in user, change: super admin)
 * ============================================================ */
if ($action === 'price_get' && $method === 'GET') {
    $u = require_auth();
    $data = ['price_per_kg' => price_per_kg(), 'history' => []];
    if ($u['role'] === 'attendant') {
        try {
            $data['history'] = $pdo->query(
                "SELECT price, changed_by, changed_at FROM price_history ORDER BY id DESC LIMIT 10"
            )->fetchAll();
        } catch (Throwable $e) { /* table not created yet */ }
    }
    ok($data);
}

if ($action === 'price_set' && $method === 'POST') {
    $me = require_super();
    $in = json_in();
    $raw = $in['price'] ?? null;
    if (!is_numeric($raw)) fail('Enter the new price per kilo.');
    $price = round((float)$raw, 2);
    if ($price < 1 || $price > 10000) fail('Price must be between ₱1 and ₱10,000 per kilo.');

    $now = date('Y-m-d H:i:s');
    $pdo->beginTransaction();
    try {
        $pdo->prepare(
            "INSERT INTO settings (setting_key, setting_value, updated_at, updated_by)
             VALUES ('price_per_kg', ?, ?, ?)
             ON DUPLICATE KEY UPDATE setting_value=VALUES(setting_value), updated_at=VALUES(updated_at), updated_by=VALUES(updated_by)"
        )->execute([(string)$price, $now, $me['name']]);
        $pdo->prepare("INSERT INTO price_history (price, changed_by, changed_at) VALUES (?,?,?)")
            ->execute([$price, $me['name'], $now]);
        $pdo->commit();
    } catch (Throwable $e) {
        $pdo->rollBack();
        fail('Could not save the price. Did you run the setup SQL?', 500);
    }
    ok(['price_per_kg' => $price], 'Price updated. New orders will use the new rate.');
}

/* ============================================================
 *  SUPER ADMIN: attendant accounts + troubleshooting
 * ============================================================ */
if ($action === 'admin_attendant_list' && $method === 'GET') {
    require_super();
    $rows = $pdo->query(
        "SELECT id, name, username, email, is_active, is_super, password_hash FROM attendants ORDER BY is_super DESC, name"
    )->fetchAll();
    foreach ($rows as &$r) {
        $h = (string)($r['password_hash'] ?? '');
        $r['password_state'] = $h === '' ? 'missing'
            : (in_array(substr($h, 0, 4), ['$2y$', '$2a$', '$2b$'], true) ? 'secure' : 'plain');
        unset($r['password_hash']);
        $r['id']        = (int)$r['id'];
        $r['is_active'] = (int)$r['is_active'];
        $r['is_super']  = (int)$r['is_super'];
    }
    unset($r);
    ok($rows);
}

if ($action === 'admin_attendant_create' && $method === 'POST') {
    require_super();
    $in = json_in();
    $name     = trim($in['name'] ?? '');
    $username = strtolower(trim($in['username'] ?? ''));
    $email    = strtolower(trim($in['email'] ?? ''));
    $password = (string)($in['password'] ?? '');
    $super    = !empty($in['is_super']) ? 1 : 0;

    if ($name === '' || mb_strlen($name) > 100) fail('Enter the full name.');
    if (!preg_match('/^[a-z0-9._-]{3,20}$/', $username)) fail('Username must be 3-20 characters (letters, numbers, . _ -).');
    if (!filter_var($email, FILTER_VALIDATE_EMAIL)) fail('Enter a valid email address.');
    if (strlen($password) < 8) fail('Password must be at least 8 characters.');

    $c = $pdo->prepare("SELECT 1 FROM attendants WHERE LOWER(email)=? OR LOWER(username)=?");
    $c->execute([$email, $username]);
    if ($c->fetch()) fail('That email or username already belongs to a staff account.', 409);
    $c = $pdo->prepare("SELECT 1 FROM customers WHERE LOWER(email)=? OR LOWER(username)=?");
    $c->execute([$email, $username]);
    if ($c->fetch()) fail('That email or username belongs to a customer. Use a different one.', 409);

    $pdo->prepare(
        "INSERT INTO attendants (name, username, email, password_hash, is_active, is_super) VALUES (?,?,?,?,1,?)"
    )->execute([$name, $username, $email, password_hash($password, PASSWORD_BCRYPT), $super]);
    ok(['id' => (int)$pdo->lastInsertId()], 'Staff account created.');
}

if ($action === 'admin_attendant_update' && $method === 'POST') {
    $me = require_super();
    $in = json_in();
    $id       = (int)($in['id'] ?? 0);
    $name     = trim($in['name'] ?? '');
    $username = strtolower(trim($in['username'] ?? ''));
    $email    = strtolower(trim($in['email'] ?? ''));
    $active   = !empty($in['is_active']) ? 1 : 0;
    $super    = !empty($in['is_super']) ? 1 : 0;

    $cur = $pdo->prepare("SELECT * FROM attendants WHERE id=?");
    $cur->execute([$id]);
    if (!$cur->fetch()) fail('Account not found.', 404);

    if ($name === '' || mb_strlen($name) > 100) fail('Enter the full name.');
    if (!preg_match('/^[a-z0-9._-]{3,20}$/', $username)) fail('Username must be 3-20 characters (letters, numbers, . _ -).');
    if (!filter_var($email, FILTER_VALIDATE_EMAIL)) fail('Enter a valid email address.');

    if ($id === (int)$me['id'] && !$active) fail('You cannot deactivate your own account.');
    if ($id === (int)$me['id'] && !$super)  fail('You cannot remove your own super admin access.');

    $c = $pdo->prepare("SELECT 1 FROM attendants WHERE (LOWER(email)=? OR LOWER(username)=?) AND id<>?");
    $c->execute([$email, $username, $id]);
    if ($c->fetch()) fail('That email or username is used by another staff account.', 409);
    $c = $pdo->prepare("SELECT 1 FROM customers WHERE LOWER(email)=? OR LOWER(username)=?");
    $c->execute([$email, $username]);
    if ($c->fetch()) fail('That email or username belongs to a customer. Use a different one.', 409);

    // there must always be at least one active super admin
    $n = $pdo->prepare("SELECT COUNT(*) FROM attendants WHERE is_super=1 AND is_active=1 AND id<>?");
    $n->execute([$id]);
    if ((int)$n->fetchColumn() === 0 && !($super && $active)) fail('At least one active super admin is required.', 409);

    $pdo->prepare(
        "UPDATE attendants SET name=?, username=?, email=?, is_active=?, is_super=? WHERE id=?"
    )->execute([$name, $username, $email, $active, $super, $id]);
    ok(null, 'Account updated. Changes to permissions apply the next time they sign in.');
}

if ($action === 'admin_attendant_password' && $method === 'POST') {
    require_super();
    $in = json_in();
    $id  = (int)($in['id'] ?? 0);
    $new = (string)($in['new_password'] ?? '');
    if (strlen($new) < 8) fail('Password must be at least 8 characters.');
    $st = $pdo->prepare("UPDATE attendants SET password_hash=? WHERE id=?");
    $st->execute([password_hash($new, PASSWORD_BCRYPT), $id]);
    $e = $pdo->prepare("SELECT 1 FROM attendants WHERE id=?");
    $e->execute([$id]);
    if (!$e->fetchColumn()) fail('Account not found.', 404);
    ok(null, 'Password changed. Share the new password with the staff member privately.');
}

if ($action === 'admin_diagnose' && $method === 'POST') {
    require_super();
    $in = json_in();
    $identity = trim($in['identity'] ?? '');
    if ($identity === '') fail('Enter the staff email or username.');

    $checks = [];
    $add = function (string $status, string $label, string $detail) use (&$checks) {
        $checks[] = ['status' => $status, 'label' => $label, 'detail' => $detail];
    };

    $st = $pdo->prepare("SELECT * FROM attendants WHERE LOWER(email)=LOWER(?) OR LOWER(username)=LOWER(?)");
    $st->execute([$identity, $identity]);
    $rows = $st->fetchAll();
    $accountId = null;

    if (!$rows) {
        $add('fail', 'Staff account', 'No staff account has that email or username. Check the spelling, or create the account.');
        $c = $pdo->prepare("SELECT 1 FROM customers WHERE LOWER(email)=LOWER(?) OR LOWER(username)=LOWER(?)");
        $c->execute([$identity, $identity]);
        if ($c->fetch()) {
            $add('warn', 'Customer account found', 'This email or username belongs to a customer. Customers sign in as customers and cannot open staff pages. Create a separate staff account if this person works here.');
        }
    } else {
        $a = $rows[0];
        $accountId = (int)$a['id'];
        $add('ok', 'Staff account', 'Found ' . $a['name'] . ' (' . $a['username'] . ', ' . $a['email'] . ').');
        if (count($rows) > 1) {
            $add('warn', 'Duplicate accounts', count($rows) . ' staff accounts match. Sign-in may pick the wrong one. Give each account a unique email and username.');
        }

        if ((int)$a['is_active'] === 1) $add('ok', 'Account status', 'Active.');
        else $add('fail', 'Account status', 'Deactivated. Sign-in is blocked. Edit the account and tick "Active".');

        $h = (string)($a['password_hash'] ?? '');
        if ($h === '') {
            $add('fail', 'Password', 'No password is set. Use Reset password.');
        } elseif (in_array(substr($h, 0, 4), ['$2y$', '$2a$', '$2b$'], true)) {
            $add('ok', 'Password', 'Stored securely (hashed).');
        } else {
            $add('warn', 'Password', 'Stored as plain text (old format). It works, but is not safe. Use Reset password to secure it.');
        }

        if (!filter_var($a['email'], FILTER_VALIDATE_EMAIL)) {
            $add('warn', 'Email format', 'The saved email does not look valid. Edit the account to fix it.');
        }
        if (!preg_match('/^[a-z0-9._-]{3,20}$/i', (string)$a['username'])) {
            $add('warn', 'Username format', 'The username has unusual characters or length. Edit the account to fix it.');
        }

        $c = $pdo->prepare("SELECT 1 FROM customers WHERE LOWER(email)=LOWER(?) OR LOWER(username)=LOWER(?)");
        $c->execute([$a['email'], $a['username']]);
        if ($c->fetch()) {
            $add('warn', 'Shared with a customer', 'A customer uses the same email or username. Staff sign-in is checked first, so the customer cannot sign in with it. Change one of them.');
        }

        $add('ok', 'Role', ((int)($a['is_super'] ?? 0) === 1) ? 'Super admin.' : 'Attendant.');
    }

    $bad  = count(array_filter($checks, fn($c) => $c['status'] === 'fail'));
    $warn = count(array_filter($checks, fn($c) => $c['status'] === 'warn'));
    $summary = $bad ? 'Problems found that block sign-in.'
        : ($warn ? 'Can probably sign in, but there are things to fix.'
                 : 'No problems found. If they still cannot sign in, reset their password and try again.');

    ok(['checks' => $checks, 'account_id' => $accountId, 'summary' => $summary]);
}

/* ============================================================
 *  POS / TRANSACTIONS (any attendant)
 * ============================================================ */
if ($action === 'pos_open' && $method === 'GET') {
    require_auth('attendant');
    $q = trim($_GET['q'] ?? '');
    $rate = price_per_kg();

    if ($q !== '') {
        $like = "%$q%";
        $stmt = $pdo->prepare("SELECT * FROM orders WHERE id LIKE ? OR customer_name LIKE ? ORDER BY received_at DESC LIMIT 200");
        $stmt->execute([$like, $like]);
    } else {
        $stmt = $pdo->query("SELECT * FROM orders ORDER BY received_at DESC LIMIT 200");
    }
    $orders = $stmt->fetchAll();

    $paid = [];
    foreach ($pdo->query("SELECT order_id, SUM(amount) AS paid FROM payments GROUP BY order_id")->fetchAll() as $r) {
        $paid[$r['order_id']] = (float)$r['paid'];
    }

    $out = [];
    foreach ($orders as $o) {
        $oRate  = ($o['price_per_kg'] ?? null) !== null ? (float)$o['price_per_kg'] : $rate;
        $amount = ($o['amount'] ?? null) !== null ? (float)$o['amount'] : round((float)$o['weight_kg'] * $oRate, 2);
        $p = $paid[$o['id']] ?? 0.0;
        if ($p + 0.004 >= $amount) continue;   // fully paid
        $out[] = [
            'id' => $o['id'], 'customer_name' => $o['customer_name'], 'service' => $o['service'],
            'weight_kg' => (float)$o['weight_kg'], 'items' => (int)$o['items'], 'status' => $o['status'],
            'received_at' => $o['received_at'], 'rate' => $oRate, 'amount' => $amount,
            'paid' => $p, 'balance' => round($amount - $p, 2),
        ];
    }
    ok(['orders' => $out, 'price_per_kg' => $rate]);
}

if ($action === 'pos_pay' && $method === 'POST') {
    $u  = require_auth('attendant');
    $in = json_in();
    $orderId   = (string)($in['order_id'] ?? '');
    $method_   = (string)($in['method'] ?? '');
    $tendered  = (float)($in['tendered'] ?? 0);
    $reference = trim((string)($in['reference'] ?? ''));

    $st = $pdo->prepare("SELECT * FROM orders WHERE id=?");
    $st->execute([$orderId]);
    $o = $st->fetch();
    if (!$o) fail('Order not found.', 404);

    $pdo->beginTransaction();
    try {
        // optional: confirm the real weight at the counter before charging
        if (isset($in['weight']) && is_numeric($in['weight'])) {
            $w = round((float)$in['weight'], 2);
            if ($w <= 0 || $w > 500) fail('Enter a valid weight.');
            if (abs($w - (float)$o['weight_kg']) > 0.001) {
                $b0 = order_balance($pdo, $o);
                if ($b0['paid'] > 0) fail('The weight cannot be changed after a payment was recorded.', 409);
                $pdo->prepare("UPDATE orders SET weight_kg=?, amount=?, price_per_kg=? WHERE id=?")
                    ->execute([$w, round($w * $b0['rate'], 2), $b0['rate'], $orderId]);
                $st->execute([$orderId]);
                $o = $st->fetch();
            }
        }
        $pay = insert_payment($pdo, $o, $u, $method_, $tendered, $reference);
        $pdo->commit();
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        fail('Payment failed: ' . $e->getMessage(), 500);
    }
    ok(['receipt' => build_receipt($pdo, $pay)], 'Payment recorded.');
}

if ($action === 'pos_sale' && $method === 'POST') {
    $u  = require_auth('attendant');
    $in = json_in();
    $email     = strtolower(trim($in['customer_email'] ?? ''));
    $service   = (string)($in['service'] ?? 'Wash & Fold');
    $weight    = (float)($in['weight'] ?? 0);
    $items     = (int)($in['items'] ?? 0);
    $notes     = trim($in['notes'] ?? '');
    $method_   = (string)($in['method'] ?? '');
    $tendered  = (float)($in['tendered'] ?? 0);
    $reference = trim((string)($in['reference'] ?? ''));

    if (!in_array($service, ['Wash & Fold', 'Wash + Dry'], true)) fail('Choose a valid service.');
    if ($email === '') fail('Choose a customer first.');
    if ($weight <= 0 || $weight > 500 || $items <= 0) fail('Enter a valid weight and number of items.');

    $cs = $pdo->prepare("SELECT * FROM customers WHERE LOWER(email)=LOWER(?)");
    $cs->execute([$email]);
    $cust = $cs->fetch();
    if (!$cust) fail('Customer not found.', 404);

    $pdo->beginTransaction();
    try {
        $made = insert_order($pdo, $cust, $service, $weight, $items, $notes, 'pos');
        $os = $pdo->prepare("SELECT * FROM orders WHERE id=?");
        $os->execute([$made['id']]);
        $o = $os->fetch();
        $pay = insert_payment($pdo, $o, $u, $method_, $tendered, $reference);
        $pdo->commit();
    } catch (Throwable $e) {
        if ($pdo->inTransaction()) $pdo->rollBack();
        fail('Sale failed: ' . $e->getMessage(), 500);
    }
    ok(['receipt' => build_receipt($pdo, $pay)], 'Order created and paid.');
}

if ($action === 'pos_transactions' && $method === 'GET') {
    require_auth('attendant');
    $from = $_GET['from'] ?? date('Y-m-d');
    $to   = $_GET['to']   ?? date('Y-m-d');
    if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $from) || !preg_match('/^\d{4}-\d{2}-\d{2}$/', $to)) fail('Invalid dates.');

    $st = $pdo->prepare("SELECT * FROM payments WHERE paid_at >= ? AND paid_at <= ? ORDER BY paid_at DESC");
    $st->execute([$from . ' 00:00:00', $to . ' 23:59:59']);
    $rows = $st->fetchAll();

    $info = [];
    if ($rows) {
        $ids = array_values(array_unique(array_column($rows, 'order_id')));
        $in_ = implode(',', array_fill(0, count($ids), '?'));
        $os = $pdo->prepare("SELECT id, customer_name, service, weight_kg FROM orders WHERE id IN ($in_)");
        $os->execute($ids);
        foreach ($os->fetchAll() as $o) $info[$o['id']] = $o;
    }

    $totals = ['Cash' => 0.0, 'GCash' => 0.0, 'Card' => 0.0];
    $sum = 0.0;
    foreach ($rows as &$r) {
        $r['amount'] = (float)$r['amount'];
        $r['customer_name'] = $info[$r['order_id']]['customer_name'] ?? '';
        $r['service']       = $info[$r['order_id']]['service'] ?? '';
        $r['weight_kg']     = (float)($info[$r['order_id']]['weight_kg'] ?? 0);
        if (isset($totals[$r['method']])) $totals[$r['method']] += $r['amount'];
        $sum += $r['amount'];
    }
    unset($r);

    ok([
        'transactions' => $rows,
        'count'        => count($rows),
        'total'        => round($sum, 2),
        'by_method'    => array_map(fn($v) => round($v, 2), $totals),
    ]);
}

if ($action === 'pos_receipt' && $method === 'GET') {
    require_auth('attendant');
    $st = $pdo->prepare("SELECT * FROM payments WHERE id=?");
    $st->execute([$_GET['id'] ?? '']);
    $p = $st->fetch();
    if (!$p) fail('Receipt not found.', 404);
    ok(['receipt' => build_receipt($pdo, $p)]);
}

/* ============================================================
 *  MESSAGES  (customer <-> shop chat, one thread per customer)
 * ============================================================ */
function ensure_messages_table(PDO $pdo): void
{
    static $done = false;
    if ($done) return;
    $pdo->exec("CREATE TABLE IF NOT EXISTS messages (
        id INT AUTO_INCREMENT PRIMARY KEY,
        customer_id INT NOT NULL,
        sender_role VARCHAR(10) NOT NULL,
        sender_name VARCHAR(100) NULL,
        body TEXT NOT NULL,
        order_id VARCHAR(20) NULL,
        read_by_staff TINYINT(1) NOT NULL DEFAULT 0,
        read_by_customer TINYINT(1) NOT NULL DEFAULT 0,
        created_at DATETIME NOT NULL,
        INDEX (customer_id), INDEX (created_at)
    ) CHARACTER SET utf8mb4");
    $done = true;
}

function msg_clean(array $r): array
{
    $r['id']               = (int)$r['id'];
    $r['customer_id']      = (int)$r['customer_id'];
    $r['read_by_staff']    = (int)$r['read_by_staff'];
    $r['read_by_customer'] = (int)$r['read_by_customer'];
    return $r;
}

if (strncmp($action, 'msg_', 4) === 0) ensure_messages_table($pdo);

/* customer: my conversation (mark=1 also marks the shop's replies as read) */
if ($action === 'msg_mine' && $method === 'GET') {
    $u = require_auth('customer');
    if (!empty($_GET['mark'])) {
        $pdo->prepare("UPDATE messages SET read_by_customer=1 WHERE customer_id=? AND sender_role='staff' AND read_by_customer=0")
            ->execute([$u['id']]);
    }
    $st = $pdo->prepare("SELECT * FROM (SELECT * FROM messages WHERE customer_id=? ORDER BY id DESC LIMIT 300) t ORDER BY id ASC");
    $st->execute([$u['id']]);
    ok(array_map('msg_clean', $st->fetchAll()));
}

/* customer: send a message */
if ($action === 'msg_send' && $method === 'POST') {
    $u = require_auth('customer');
    $in = json_in();
    $body = trim((string)($in['body'] ?? ''));
    $orderId = trim((string)($in['order_id'] ?? '')) ?: null;
    if ($body === '') fail('Please type your message.');
    if (mb_strlen($body) > 1000) fail('Message is too long (1000 characters max).');

    // simple flood guard
    $recent = $pdo->prepare("SELECT COUNT(*) FROM messages WHERE customer_id=? AND sender_role='customer' AND created_at >= ?");
    $recent->execute([$u['id'], date('Y-m-d H:i:s', time() - 600)]);
    if ((int)$recent->fetchColumn() >= 20) fail('You are sending messages too fast. Please wait a few minutes.', 429);

    if ($orderId) {
        $o = $pdo->prepare("SELECT id FROM orders WHERE id=? AND customer_id=?");
        $o->execute([$orderId, $u['id']]);
        if (!$o->fetch()) $orderId = null;
    }
    $now = date('Y-m-d H:i:s');
    $pdo->prepare("INSERT INTO messages (customer_id, sender_role, sender_name, body, order_id, read_by_staff, read_by_customer, created_at)
                   VALUES (?, 'customer', ?, ?, ?, 0, 1, ?)")
        ->execute([$u['id'], $u['name'], $body, $orderId, $now]);
    $id = (int)$pdo->lastInsertId();
    $row = $pdo->prepare("SELECT * FROM messages WHERE id=?");
    $row->execute([$id]);
    ok(msg_clean($row->fetch()), 'Message sent');
}

/* customer: how many shop replies are unread */
if ($action === 'msg_unread' && $method === 'GET') {
    $u = require_auth('customer');
    $st = $pdo->prepare("SELECT COUNT(*) FROM messages WHERE customer_id=? AND sender_role='staff' AND read_by_customer=0");
    $st->execute([$u['id']]);
    ok(['count' => (int)$st->fetchColumn()]);
}

/* staff: how many customer messages nobody has read yet */
if ($action === 'msg_unseen' && $method === 'GET') {
    require_auth('attendant');
    $n = (int)$pdo->query("SELECT COUNT(*) FROM messages WHERE sender_role='customer' AND read_by_staff=0")->fetchColumn();
    ok(['count' => $n]);
}

/* staff: inbox (one row per customer, newest first) */
if ($action === 'msg_threads' && $method === 'GET') {
    require_auth('attendant');
    $rows = $pdo->query(
        "SELECT c.id AS customer_id, c.name, c.phone, c.email, t.unread,
                lm.body AS last_body, lm.sender_role AS last_role, lm.created_at AS last_at
         FROM (SELECT customer_id, MAX(id) AS last_id,
                      SUM(sender_role='customer' AND read_by_staff=0) AS unread
               FROM messages GROUP BY customer_id) t
         JOIN customers c ON c.id = t.customer_id
         JOIN messages lm ON lm.id = t.last_id
         ORDER BY t.last_id DESC"
    )->fetchAll();
    foreach ($rows as &$r) { $r['customer_id'] = (int)$r['customer_id']; $r['unread'] = (int)$r['unread']; }
    unset($r);
    ok($rows);
}

/* staff: open one conversation (marks the customer's messages as read) */
if ($action === 'msg_thread' && $method === 'GET') {
    require_auth('attendant');
    $cid = (int)($_GET['customer_id'] ?? 0);
    $c = $pdo->prepare("SELECT id, name, phone, email FROM customers WHERE id=?");
    $c->execute([$cid]);
    $cust = $c->fetch();
    if (!$cust) fail('Customer not found', 404);

    $pdo->prepare("UPDATE messages SET read_by_staff=1 WHERE customer_id=? AND sender_role='customer' AND read_by_staff=0")->execute([$cid]);
    $st = $pdo->prepare("SELECT * FROM (SELECT * FROM messages WHERE customer_id=? ORDER BY id DESC LIMIT 300) t ORDER BY id ASC");
    $st->execute([$cid]);
    ok(['customer' => $cust, 'messages' => array_map('msg_clean', $st->fetchAll())]);
}

/* staff: reply (the customer also gets a website notification + email) */
if ($action === 'msg_reply' && $method === 'POST') {
    $u = require_auth('attendant');
    $in = json_in();
    $cid  = (int)($in['customer_id'] ?? 0);
    $body = trim((string)($in['body'] ?? ''));
    if ($body === '') fail('Please type your reply.');
    if (mb_strlen($body) > 1000) fail('Reply is too long (1000 characters max).');

    $c = $pdo->prepare("SELECT id, name FROM customers WHERE id=?");
    $c->execute([$cid]);
    $cust = $c->fetch();
    if (!$cust) fail('Customer not found', 404);

    $now = date('Y-m-d H:i:s');
    $pdo->prepare("INSERT INTO messages (customer_id, sender_role, sender_name, body, order_id, read_by_staff, read_by_customer, created_at)
                   VALUES (?, 'staff', ?, ?, NULL, 1, 0, ?)")
        ->execute([$cid, $u['name'], $body, $now]);
    $id = (int)$pdo->lastInsertId();

    try {
        notify_customer($cid, null, 'New reply from May Lavandera',
            "Hi {$cust['name']},\n\n$body\n\n- {$u['name']}, May Lavandera\n\nYou can reply from the Messages page of your account.");
    } catch (Throwable $e) { notify_log('notify failed: ' . $e->getMessage()); }

    $row = $pdo->prepare("SELECT * FROM messages WHERE id=?");
    $row->execute([$id]);
    ok(msg_clean($row->fetch()), 'Reply sent');
}

/* ============================================================
 *  404
 * ============================================================ */
fail("Unknown action: $action", 404);