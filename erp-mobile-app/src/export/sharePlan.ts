export const MANUAL_ATTACH_NOTICE =
  'The file was saved on this device. It is not attached and it was not sent. Attach that file yourself. Nothing was sent automatically.';

export type ShareChannel = 'download' | 'native' | 'whatsapp' | 'email' | 'print' | 'copy-link';

export interface ShareFileRequest {
  filename: string;
  mime: string;
  title: string;
  channel: ShareChannel;
}

export type SharePlan =
  | { action: 'native'; notice: string }
  | { action: 'download-only'; notice: string }
  | { action: 'download-and-manual'; notice: string; open: 'whatsapp' | 'email' }
  | { action: 'print' }
  | { action: 'cancelled'; notice: string }
  | { action: 'rejected'; notice: string };

const APP_HOSTS = new Set(['erp.ndmcore.com', 'localhost', '127.0.0.1']);

export function isShareCancel(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = String((err as { name?: string }).name || '');
  if (name === 'AbortError') return true;
  const message = String((err as { message?: string }).message || '').toLowerCase();
  return message.includes('abort') || message.includes('cancell') || message.includes('cancel');
}

/**
 * Desktop browsers cannot attach a file to WhatsApp or email.
 * Native share is used only when the platform can share files and the click is a user gesture.
 */
export function planFileShare(input: {
  channel: ShareChannel;
  canShareFiles: boolean;
  userActivated: boolean;
}): SharePlan {
  if (input.channel === 'print') return { action: 'print' };
  if (input.channel === 'copy-link') {
    return { action: 'rejected', notice: 'No authorized document link is available. A public link was not created.' };
  }
  if (input.channel === 'download') {
    return { action: 'download-only', notice: 'File downloaded.' };
  }
  if (input.channel === 'native') {
    if (!input.userActivated) {
      return { action: 'download-only', notice: `Share needs a click. ${MANUAL_ATTACH_NOTICE}` };
    }
    if (input.canShareFiles) {
      return {
        action: 'native',
        notice: 'The share sheet opened with the file. Nothing is sent until you confirm in the app you pick.',
      };
    }
    return { action: 'download-only', notice: MANUAL_ATTACH_NOTICE };
  }
  if (!input.userActivated) {
    return { action: 'download-only', notice: MANUAL_ATTACH_NOTICE };
  }
  if (input.canShareFiles && (input.channel === 'whatsapp' || input.channel === 'email')) {
    return {
      action: 'native',
      notice: 'The share sheet opened with the file. Pick WhatsApp or Mail yourself. Nothing was sent automatically.',
    };
  }
  if (input.channel === 'whatsapp' || input.channel === 'email') {
    return {
      action: 'download-and-manual',
      open: input.channel,
      notice: MANUAL_ATTACH_NOTICE,
    };
  }
  return { action: 'download-only', notice: MANUAL_ATTACH_NOTICE };
}

export interface AuthorizedLink {
  ok: true;
  expiresAt: number;
}

export interface RejectedLink {
  ok: false;
  reason: 'invalid' | 'insecure' | 'host' | 'no-expiry' | 'expired';
}

/**
 * Copy-link is allowed only for this ERP host and only when the URL itself expires.
 * Storage signed URLs and third-party converters are rejected. This does not create a URL.
 */
export function evaluateAuthorizedLink(url: string, nowMs: number): AuthorizedLink | RejectedLink {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { ok: false, reason: 'invalid' };
  }
  const local = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && local)) {
    return { ok: false, reason: 'insecure' };
  }
  if (!APP_HOSTS.has(parsed.hostname)) return { ok: false, reason: 'host' };
  const expRaw = parsed.searchParams.get('expires');
  if (!expRaw || !/^\d{10,13}$/.test(expRaw)) return { ok: false, reason: 'no-expiry' };
  const expiresAt = expRaw.length <= 10 ? Number(expRaw) * 1000 : Number(expRaw);
  if (!Number.isFinite(expiresAt) || expiresAt <= nowMs) return { ok: false, reason: 'expired' };
  return { ok: true, expiresAt };
}

export function honestShareText(summary: string): string {
  const body = summary.trim();
  const note = 'No file is attached to this message. Download it in the ERP and attach it yourself. Nothing was sent automatically.';
  if (!body) return note;
  if (/not attached|nothing was sent/i.test(body)) return body;
  return `${body}\n\n${note}`;
}
