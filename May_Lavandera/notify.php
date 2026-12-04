<?php
/**
 * ============================================================
 *  MAY LAVANDERA — NOTIFICATIONS (website + email + SMS)
 *  File: notify.php   (loaded by api.php)
 * ============================================================
 *  Every notification is ALWAYS saved for the website (the bell on the
 *  customer dashboard). Email and SMS are sent on top of that, only if you
 *  turn them on below. Problems are written to notify.log, they never break
 *  the order/payment the attendant is working on.
 *
 *  KEEP THIS FILE PRIVATE: it holds your passwords / API key.
 */
declare(strict_types=1);

/* ------------------------------------------------------------
 * 1) EMAIL  (Gmail SMTP)
 *    - Turn on 2-Step Verification on the shop's Google account
 *    - Google Account > Security > App passwords > create one
 *    - Paste the 16-character app password in SMTP_PASS (no spaces)
 * ------------------------------------------------------------ */
define('NOTIFY_EMAIL_ENABLED', true);          // change to true when ready
define('SMTP_HOST', 'smtp.gmail.com');
define('SMTP_PORT', 465);                       // 465 = SSL, 587 = STARTTLS
define('SMTP_USER', 'sagaral.juliana03@gmail.com');
define('SMTP_PASS', 'flwzkpldfuyffyjv');
define('MAIL_FROM_EMAIL', SMTP_USER);
define('MAIL_FROM_NAME', 'May Lavandera');
define('SMTP_VERIFY_SSL', true);                // set false ONLY if notify.log shows "certificate verify failed"

/* ------------------------------------------------------------
 * 2) SMS  (Semaphore, Philippines: https://semaphore.co)
 *    - Create an account, copy your API key
 *    - SMS credits are paid, so only the important messages are texted
 *      (order received + ready). Everything else is email + website.
 * ------------------------------------------------------------ */
define('NOTIFY_SMS_ENABLED', true);            // change to true when ready
define('SEMAPHORE_API_KEY', '');
define('SMS_SENDER_NAME', '');                  // optional, must be approved by Semaphore; leave '' to use the default

/* ============================================================ */

$GLOBALS['__outbox'] = [];

function notify_log(string $line): void
{
    @file_put_contents(__DIR__ . '/notify.log', '[' . date('Y-m-d H:i:s') . '] ' . $line . "\n", FILE_APPEND);
}

function outbox_add(array $m): void { $GLOBALS['__outbox'][] = $m; }
function outbox_clear(): void       { $GLOBALS['__outbox'] = []; }

/* Sends everything queued during this request (called after the response is out) */
function outbox_flush(): void
{
    $items = $GLOBALS['__outbox'];
    $GLOBALS['__outbox'] = [];
    if (!$items) return;
    @set_time_limit(60);

    foreach ($items as $m) {
        try {
            if ($m['type'] === 'email') {
                if (!NOTIFY_EMAIL_ENABLED) continue;
                send_email($m['to'], $m['name'], $m['subject'], $m['body']);
                notify_log("EMAIL sent to {$m['to']}: {$m['subject']}");
            } elseif ($m['type'] === 'sms') {
                if (!NOTIFY_SMS_ENABLED) continue;
                send_sms($m['to'], $m['body']);
                notify_log("SMS sent to {$m['to']}");
            }
        } catch (Throwable $e) {
            notify_log(strtoupper($m['type']) . " FAILED to {$m['to']}: " . $e->getMessage());
        }
    }
}

/* ------------------------------------------------------------
 * Main entry: website notification now, email/SMS queued
 * ------------------------------------------------------------ */
function notify_customer(int $customerId, ?string $orderId, string $subject, string $message, string $smsText = ''): void
{
    $pdo = db();
    $c = $pdo->prepare("SELECT name, email, phone FROM customers WHERE id=?");
    $c->execute([$customerId]);
    $cust = $c->fetch();
    if (!$cust) return;

    // 1) website (bell)
    $id = 'N-' . time() . '-' . random_int(100, 999);
    $pdo->prepare(
        "INSERT INTO notifications
         (id, customer_id, customer_email, order_id, channel, recipient, subject, message)
         VALUES (?,?,?,?,?,?,?,?)"
    )->execute([$id, $customerId, $cust['email'], $orderId, 'app', $cust['email'], $subject, $message]);

    // 2) email
    if (!empty($cust['email'])) {
        outbox_add(['type' => 'email', 'to' => $cust['email'], 'name' => (string)$cust['name'], 'subject' => $subject, 'body' => $message]);
    }
    // 3) SMS (only when a short text is given)
    if ($smsText !== '' && !empty($cust['phone'])) {
        outbox_add(['type' => 'sms', 'to' => $cust['phone'], 'body' => $smsText]);
    }
}

/* Wording for each order status: [subject, email body, sms text ('' = no SMS)] */
function order_notice(string $status, array $o): array
{
    $id    = $o['id'];
    $name  = $o['customer_name'] ?: 'Customer';
    $kg    = rtrim(rtrim(number_format((float)$o['weight_kg'], 2, '.', ''), '0'), '.');
    $money = number_format((float)($o['amount'] ?? 0), 2);
    $sign  = "\n\nThank you,\nMay Lavandera";

    switch ($status) {
        case 'Received':
            return [
                "Order $id received",
                "Hi $name,\n\nWe received your laundry order $id ({$o['service']}, {$kg}kg). Amount: PHP $money.\n\nWe will keep you updated as it moves along." . $sign,
                "May Lavandera: Order $id received ({$kg}kg {$o['service']}, PHP $money). We will text you when it is ready.",
            ];
        case 'Washing':
            return ["Order $id is being washed", "Hi $name,\n\nYour laundry order $id is now being washed." . $sign, ''];
        case 'Drying':
            return ["Order $id is drying", "Hi $name,\n\nYour laundry order $id is now being dried." . $sign, ''];
        case 'Ready':
            return [
                "Order $id is ready for pickup",
                "Hi $name,\n\nGood news! Your laundry order $id is READY for pickup. Amount due: PHP $money." . $sign,
                "May Lavandera: Your order $id is READY for pickup. Amount: PHP $money.",
            ];
        case 'Claimed':
            return ["Order $id picked up", "Hi $name,\n\nYour order $id has been picked up. Thank you for choosing May Lavandera!" . $sign, ''];
    }
    return ["Order $id update", "Hi $name,\n\nYour order $id is now: $status." . $sign, ''];
}

/* ------------------------------------------------------------
 * SMS via Semaphore
 * ------------------------------------------------------------ */
function normalize_ph_number(string $raw): ?string
{
    $d = preg_replace('/\D+/', '', $raw);
    if (strlen($d) === 12 && strpos($d, '63') === 0) return $d;
    if (strlen($d) === 11 && $d[0] === '0')          return '63' . substr($d, 1);
    if (strlen($d) === 10 && $d[0] === '9')          return '63' . $d;
    return null;
}

function send_sms(string $phone, string $text): void
{
    if (SEMAPHORE_API_KEY === '') throw new RuntimeException('SEMAPHORE_API_KEY is empty.');
    $number = normalize_ph_number($phone);
    if (!$number) throw new RuntimeException("Phone number '$phone' is not a valid PH mobile number.");

    $fields = ['apikey' => SEMAPHORE_API_KEY, 'number' => $number, 'message' => $text];
    if (SMS_SENDER_NAME !== '') $fields['sendername'] = SMS_SENDER_NAME;

    $ctx = stream_context_create(['http' => [
        'method'        => 'POST',
        'header'        => "Content-Type: application/x-www-form-urlencoded\r\n",
        'content'       => http_build_query($fields),
        'timeout'       => 8,
        'ignore_errors' => true,
    ]]);
    $res = @file_get_contents('https://api.semaphore.co/api/v4/messages', false, $ctx);
    if ($res === false) throw new RuntimeException('Could not reach Semaphore (check internet / openssl).');

    $statusLine = $http_response_header[0] ?? '';
    if (!preg_match('~\s2\d\d\s~', $statusLine)) {
        throw new RuntimeException("Semaphore said: $statusLine $res");
    }
}

/* ------------------------------------------------------------
 * Email via SMTP (no extra libraries needed)
 * ------------------------------------------------------------ */
function smtp_read($fp): string
{
    $data = '';
    while (($line = fgets($fp, 515)) !== false) {
        $data .= $line;
        if (isset($line[3]) && $line[3] === ' ') break;
    }
    return $data;
}

function smtp_cmd($fp, string $cmd, array $expect, string $label = ''): string
{
    fwrite($fp, $cmd . "\r\n");
    $r = smtp_read($fp);
    if (!in_array((int)substr($r, 0, 3), $expect, true)) {
        throw new RuntimeException('SMTP error' . ($label ? " at $label" : '') . ': ' . trim($r));
    }
    return $r;
}

function send_email(string $to, string $toName, string $subject, string $body): void
{
    if (SMTP_USER === 'yourshop@gmail.com' || SMTP_PASS === 'your-16-char-app-password') {
        throw new RuntimeException('Email is enabled but SMTP_USER / SMTP_PASS are still the placeholders in notify.php.');
    }
    $ctx = stream_context_create(['ssl' => [
        'verify_peer'      => SMTP_VERIFY_SSL,
        'verify_peer_name' => SMTP_VERIFY_SSL,
    ]]);
    $scheme = SMTP_PORT === 465 ? 'ssl://' : 'tcp://';
    $fp = @stream_socket_client($scheme . SMTP_HOST . ':' . SMTP_PORT, $errno, $errstr, 8, STREAM_CLIENT_CONNECT, $ctx);
    if (!$fp) throw new RuntimeException("Cannot connect to SMTP: $errstr ($errno)");
    stream_set_timeout($fp, 8);

    try {
        $r = smtp_read($fp);
        if ((int)substr($r, 0, 3) !== 220) throw new RuntimeException('SMTP greeting: ' . trim($r));
        smtp_cmd($fp, 'EHLO localhost', [250], 'EHLO');

        if (SMTP_PORT !== 465) {
            smtp_cmd($fp, 'STARTTLS', [220], 'STARTTLS');
            if (!stream_socket_enable_crypto($fp, true, STREAM_CRYPTO_METHOD_TLS_CLIENT)) {
                throw new RuntimeException('Could not start TLS.');
            }
            smtp_cmd($fp, 'EHLO localhost', [250], 'EHLO (TLS)');
        }

        smtp_cmd($fp, 'AUTH LOGIN', [334], 'AUTH');
        smtp_cmd($fp, base64_encode(SMTP_USER), [334], 'username');
        smtp_cmd($fp, base64_encode(SMTP_PASS), [235], 'password (use a Gmail App Password)');
        smtp_cmd($fp, 'MAIL FROM:<' . MAIL_FROM_EMAIL . '>', [250], 'MAIL FROM');
        smtp_cmd($fp, 'RCPT TO:<' . $to . '>', [250, 251], 'RCPT TO');
        smtp_cmd($fp, 'DATA', [354], 'DATA');

        $enc = fn(string $s) => '=?UTF-8?B?' . base64_encode($s) . '?=';
        $msg  = 'Date: ' . date('r') . "\r\n";
        $msg .= 'From: ' . $enc(MAIL_FROM_NAME) . ' <' . MAIL_FROM_EMAIL . ">\r\n";
        $msg .= 'To: ' . ($toName !== '' ? $enc($toName) . ' ' : '') . '<' . $to . ">\r\n";
        $msg .= 'Subject: ' . $enc($subject) . "\r\n";
        $msg .= "MIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n";
        $msg .= chunk_split(base64_encode($body));

        fwrite($fp, $msg . "\r\n.\r\n");
        $r = smtp_read($fp);
        if ((int)substr($r, 0, 3) !== 250) throw new RuntimeException('Message rejected: ' . trim($r));
        @fwrite($fp, "QUIT\r\n");
    } finally {
        fclose($fp);
    }
}