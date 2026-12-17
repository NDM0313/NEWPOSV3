/**
 * Share a file the caller already produced.
 * WhatsApp and email cannot attach a file from a browser.
 * This module never claims a file was attached or delivered, and it does not
 * call WhatsApp Cloud, Meta, Chatwoot, or n8n.
 */

import { downloadBlob } from '@/app/export/downloadBlob';
import {
  evaluateAuthorizedLink,
  honestShareText,
  isShareCancel,
  planFileShare,
  type SharePlan,
} from '@/app/export/sharePlan';
import { buildWhatsAppUrl, openWhatsAppShare as openWhatsAppShareImpl } from '@/app/lib/phoneWhatsApp';
import {
  pdfExportService,
  type DocumentType,
  type PdfExportOptions,
} from './pdfExportService';

export interface ShareOptions {
  documentType: DocumentType;
  reference?: string;
  title?: string;
  message?: string;
}

export interface ShareFileInput {
  blob: Blob;
  filename: string;
  mime: string;
  title: string;
  text?: string;
  phone?: string | null;
  channel: 'download' | 'native' | 'whatsapp' | 'email';
}

export interface ShareFileResult {
  plan: SharePlan;
  filename: string;
}

export async function downloadAsPdf(
  element: HTMLElement,
  options: ShareOptions & PdfExportOptions
): Promise<void> {
  const filename = pdfExportService.suggestedPdfFilename(
    options.documentType,
    options.reference
  );
  await pdfExportService.downloadPdf(element, filename, {
    format: options.format,
    scale: options.scale,
    orientation: options.orientation,
  });
}

export function getWhatsAppShareUrl(phone: string | null, text: string): string {
  return buildWhatsAppUrl(phone || undefined, honestShareText(text));
}

export function shareViaWhatsApp(text: string, phone?: string | null): void {
  openWhatsAppShareImpl(phone ?? undefined, honestShareText(text));
}

export function getEmailShareUrl(subject: string, body?: string): string {
  const params = new URLSearchParams();
  params.set('subject', subject);
  if (body) params.set('body', honestShareText(body));
  return `mailto:?${params.toString()}`;
}

export function shareViaEmail(subject: string, body?: string): void {
  window.location.href = getEmailShareUrl(subject, body);
}

export function buildShareMessage(options: ShareOptions): string {
  const title = options.title || `${options.documentType}${options.reference ? ` ${options.reference}` : ''}`;
  return honestShareText(options.message || title);
}

function canShareFile(file: File): boolean {
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') return false;
  if (typeof navigator.canShare !== 'function') return false;
  try {
    return navigator.canShare({ files: [file] });
  } catch {
    return false;
  }
}

export async function shareProducedFile(input: ShareFileInput): Promise<ShareFileResult> {
  const filename = input.filename;
  const file = new File([input.blob], filename, { type: input.mime });
  const plan = planFileShare({
    channel: input.channel,
    canShareFiles: canShareFile(file),
    userActivated: true,
  });
  if (plan.action === 'native') {
    try {
      await navigator.share({
        files: [file],
        title: input.title,
        text: honestShareText(input.text || input.title),
      });
      return { plan, filename };
    } catch (err) {
      if (isShareCancel(err)) {
        return { plan: { action: 'cancelled', notice: 'Share cancelled. Nothing was sent.' }, filename };
      }
      downloadBlob(input.blob, filename);
      return {
        plan: {
          action: 'download-only',
          notice: 'The share sheet failed. The file was saved instead. It was not sent.',
        },
        filename,
      };
    }
  }
  if (plan.action === 'download-only' || plan.action === 'download-and-manual') {
    downloadBlob(input.blob, filename);
  }
  if (plan.action === 'download-and-manual' && plan.open === 'whatsapp') {
    shareViaWhatsApp(input.text || input.title, input.phone);
  }
  if (plan.action === 'download-and-manual' && plan.open === 'email') {
    shareViaEmail(input.title, input.text || input.title);
  }
  return { plan, filename };
}

export function copyAuthorizedLink(url: string): { ok: true; expiresAt: number } | { ok: false; reason: string } {
  const verdict = evaluateAuthorizedLink(url, Date.now());
  if (!verdict.ok) return verdict;
  return verdict;
}

export const documentShareService = {
  downloadAsPdf,
  getWhatsAppShareUrl,
  shareViaWhatsApp,
  getEmailShareUrl,
  shareViaEmail,
  buildShareMessage,
  shareProducedFile,
  copyAuthorizedLink,
};
