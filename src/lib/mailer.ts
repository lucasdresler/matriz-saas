import net from 'node:net';
import tls from 'node:tls';
import { optionalEnv } from '@/lib/env';

export interface TransactionalEmailInput {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export interface TransactionalEmailResult {
  configured: boolean;
  sent: boolean;
  provider?: 'resend' | 'smtp';
  error?: string;
}

function isPlaceholder(val?: string): boolean {
  if (!val) return true;
  const lower = val.trim().toLowerCase();
  return !lower || lower.startsWith('replace-with-') || lower.startsWith('sua-') || lower.startsWith('seu-');
}

function getResendConfig(): { apiKey: string; from: string } | null {
  const apiKey = optionalEnv('RESEND_API_KEY')?.trim();
  if (isPlaceholder(apiKey)) return null;
  const from =
    optionalEnv('MAIL_FROM')?.trim() ||
    optionalEnv('SMTP_FROM')?.trim() ||
    'AllLogic Online <contato@alllogiconline.com.br>';
  return { apiKey: apiKey!, from };
}

function getSmtpConfig(): {
  host: string;
  port: number;
  user: string;
  password: string;
  from: string;
  secure: boolean;
} | null {
  const host = optionalEnv('SMTP_HOST')?.trim();
  const user = optionalEnv('SMTP_USER')?.trim();
  const password = (optionalEnv('SMTP_PASSWORD') || optionalEnv('SMTP_PASS'))?.trim();
  if (isPlaceholder(host) || isPlaceholder(user) || isPlaceholder(password)) return null;

  const portRaw = Number.parseInt(optionalEnv('SMTP_PORT') || '465', 10);
  const port = Number.isFinite(portRaw) && portRaw > 0 && portRaw <= 65535 ? portRaw : 465;
  const secureEnv = optionalEnv('SMTP_USE_TLS')?.trim().toLowerCase();
  const secure = secureEnv === 'false' ? false : port === 465;
  const from =
    optionalEnv('SMTP_FROM')?.trim() ||
    optionalEnv('MAIL_FROM')?.trim() ||
    `AllLogic Online <${user}>`;

  return { host: host!, port, user: user!, password: password!, from, secure };
}

export function isTransactionalEmailConfigured(): boolean {
  return Boolean(getResendConfig() || getSmtpConfig());
}

function extractEmailAddress(fromHeader: string): string {
  const match = fromHeader.match(/<([^>]+)>/);
  return (match ? match[1] : fromHeader).trim();
}

function sanitizeHeaderValue(value: string): string {
  return String(value || '').replace(/[\r\n]+/g, ' ').trim();
}

function encodeMimeSubject(subject: string): string {
  const clean = sanitizeHeaderValue(subject);
  if (/^[\x20-\x7E]*$/.test(clean)) return clean;
  return `=?UTF-8?B?${Buffer.from(clean, 'utf8').toString('base64')}?=`;
}

function buildMimeMessage(from: string, input: TransactionalEmailInput): string {
  const cleanTo = sanitizeHeaderValue(input.to);
  const cleanFrom = sanitizeHeaderValue(from);
  const boundary = `alllogic-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

  const headers = [
    `From: ${cleanFrom}`,
    `To: ${cleanTo}`,
    `Subject: ${encodeMimeSubject(input.subject)}`,
    'MIME-Version: 1.0',
  ];

  const textB64 = Buffer.from(input.text || '', 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n');

  if (input.html) {
    const htmlB64 = Buffer.from(input.html, 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n');
    return [
      ...headers,
      `Content-Type: multipart/alternative; boundary="${boundary}"`,
      '',
      `--${boundary}`,
      'Content-Type: text/plain; charset=UTF-8',
      'Content-Transfer-Encoding: base64',
      '',
      textB64,
      `--${boundary}`,
      'Content-Type: text/html; charset=UTF-8',
      'Content-Transfer-Encoding: base64',
      '',
      htmlB64,
      `--${boundary}--`,
      '',
    ].join('\r\n');
  }

  return [
    ...headers,
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    textB64,
    '',
  ].join('\r\n');
}

async function sendViaSmtp(
  cfg: NonNullable<ReturnType<typeof getSmtpConfig>>,
  input: TransactionalEmailInput
): Promise<void> {
  const TIMEOUT_MS = 12_000;
  const mailFrom = extractEmailAddress(cfg.from);
  const rcptTo = extractEmailAddress(input.to);
  const rawMime = buildMimeMessage(cfg.from, input).replace(/^\./gm, '..');

  await new Promise<void>((resolve, reject) => {
    let socket: net.Socket | tls.TLSSocket;
    let settled = false;
    let buffer = '';
    let step = 0;

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      try {
        socket?.destroy();
      } catch {
        // ignore
      }
      reject(err);
    };

    const finish = () => {
      if (settled) return;
      settled = true;
      try {
        socket?.end();
      } catch {
        // ignore
      }
      resolve();
    };

    const writeLine = (line: string) => {
      socket.write(`${line}\r\n`);
    };

    const onResponse = (code: number, line: string) => {
      if (code >= 400) {
        fail(new Error(`SMTP ${code}: ${line.slice(0, 140)}`));
        return;
      }

      if (step === 0) {
        step = 1;
        writeLine(`EHLO ${cfg.host}`);
      } else if (step === 1) {
        if (!cfg.secure && cfg.port !== 465 && line.toUpperCase().includes('STARTTLS')) {
          step = 10;
          writeLine('STARTTLS');
        } else {
          step = 2;
          writeLine('AUTH LOGIN');
        }
      } else if (step === 10) {
        const upgraded = tls.connect({
          socket: socket as net.Socket,
          servername: cfg.host,
          rejectUnauthorized: net.isIP(cfg.host) === 0,
        });
        socket = upgraded;
        bindSocket(upgraded);
        step = 11;
        writeLine(`EHLO ${cfg.host}`);
      } else if (step === 11) {
        step = 2;
        writeLine('AUTH LOGIN');
      } else if (step === 2) {
        step = 3;
        writeLine(Buffer.from(cfg.user, 'utf8').toString('base64'));
      } else if (step === 3) {
        step = 4;
        writeLine(Buffer.from(cfg.password, 'utf8').toString('base64'));
      } else if (step === 4) {
        step = 5;
        writeLine(`MAIL FROM:<${mailFrom}>`);
      } else if (step === 5) {
        step = 6;
        writeLine(`RCPT TO:<${rcptTo}>`);
      } else if (step === 6) {
        step = 7;
        writeLine('DATA');
      } else if (step === 7) {
        step = 8;
        socket.write(`${rawMime}\r\n.\r\n`);
      } else if (step === 8) {
        step = 9;
        writeLine('QUIT');
        finish();
      }
    };

    const bindSocket = (sock: net.Socket | tls.TLSSocket) => {
      sock.setTimeout(TIMEOUT_MS, () => fail(new Error('SMTP timeout')));
      sock.on('error', (err) => fail(err));
      sock.on('data', (chunk) => {
        buffer += chunk.toString('utf8');
        let idx = buffer.indexOf('\n');
        let lastCode = 0;
        let accumulated = '';
        let completedReply = false;
        while (idx !== -1) {
          const line = buffer.slice(0, idx).replace(/\r$/, '');
          buffer = buffer.slice(idx + 1);
          accumulated += `${line}\n`;
          const m = line.match(/^(\d{3})([ -])/);
          if (m) {
            lastCode = Number.parseInt(m[1], 10);
            if (m[2] === ' ') {
              completedReply = true;
              break;
            }
          }
          idx = buffer.indexOf('\n');
        }
        if (completedReply && lastCode > 0) {
          onResponse(lastCode, accumulated.trim());
        }
      });
    };

    if (cfg.secure) {
      socket = tls.connect({
        host: cfg.host,
        port: cfg.port,
        servername: cfg.host,
        rejectUnauthorized: net.isIP(cfg.host) === 0,
      });
    } else {
      socket = net.connect({ host: cfg.host, port: cfg.port });
    }
    bindSocket(socket);
  });
}

/**
 * Envia e-mail transacional via Resend API ou SMTP quando configurado.
 * Retorna `configured: false, sent: false` sem lançar exceção quando não houver
 * provedor de e-mail configurado no ambiente.
 */
export async function sendTransactionalEmail(
  input: TransactionalEmailInput
): Promise<TransactionalEmailResult> {
  const to = String(input.to || '').trim();
  if (!to || !to.includes('@')) {
    return { configured: isTransactionalEmailConfigured(), sent: false, error: 'Destinatário inválido' };
  }

  const resend = getResendConfig();
  if (resend) {
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resend.apiKey}`,
          'Content-Type': 'application/json',
        },
        signal: AbortSignal.timeout(10_000),
        body: JSON.stringify({
          from: resend.from,
          to: [to],
          subject: input.subject,
          text: input.text,
          html: input.html,
        }),
      });
      if (!res.ok) {
        const errTxt = await res.text().catch(() => '');
        return { configured: true, sent: false, provider: 'resend', error: `HTTP ${res.status}: ${errTxt.slice(0, 120)}` };
      }
      return { configured: true, sent: true, provider: 'resend' };
    } catch (err) {
      return {
        configured: true,
        sent: false,
        provider: 'resend',
        error: err instanceof Error ? err.message : 'Falha Resend',
      };
    }
  }

  const smtp = getSmtpConfig();
  if (smtp) {
    try {
      await sendViaSmtp(smtp, input);
      return { configured: true, sent: true, provider: 'smtp' };
    } catch (err) {
      return {
        configured: true,
        sent: false,
        provider: 'smtp',
        error: err instanceof Error ? err.message : 'Falha SMTP',
      };
    }
  }

  return { configured: false, sent: false };
}
