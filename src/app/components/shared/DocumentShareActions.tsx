/**
 * Document Share: Preview → Print / Download PDF / WhatsApp / Email.
 * Use with unified document views; pass contentRef pointing to the printable root (e.g. ClassicPrintBase).
 * Clicking "Preview" or "Download PDF" opens `PdfPreviewModal` so the user always sees the
 * rendered document before anything is shared or printed.
 */

import React, { useState } from 'react';
import { Button } from '@/app/components/ui/button';
import { Printer, Download, MessageCircle, Mail, X, ChevronDown, Eye } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/app/components/ui/dropdown-menu';
import { documentShareService } from '@/app/services/documentShareService';
import { exportElementToPdfBlob, type DocumentType } from '@/app/services/pdfExportService';
import { toast } from 'sonner';
import type { ThermalPaperSize } from '@/app/components/shared/invoice/ThermalReceiptLayout';
import { PdfPreviewModal } from './PdfPreviewModal';

export interface DocumentShareActionsProps {
  /** Ref to the printable DOM element (e.g. thermal-receipt-root or ClassicPrintBase root). */
  contentRef: React.RefObject<HTMLDivElement | null>;
  documentType: DocumentType;
  reference?: string;
  sharePhone?: string | null;
  format?: 'a4' | 'thermal';
  /** Roll width when format is thermal. */
  thermalPaperSize?: ThermalPaperSize;
  onPrint?: () => void;
  onClose?: () => void;
  showPrint?: boolean;
  showClose?: boolean;
}

export const DocumentShareActions: React.FC<DocumentShareActionsProps> = ({
  contentRef,
  documentType,
  reference,
  sharePhone,
  format = 'a4',
  thermalPaperSize = '58mm',
  onPrint,
  onClose,
  showPrint = true,
  showClose = true,
}) => {
  const [downloading, setDownloading] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);

  const handleDownloadPdf = async () => {
    if (!contentRef?.current) return;
    setDownloading(true);
    try {
      await documentShareService.downloadAsPdf(contentRef.current, {
        documentType,
        reference,
        title: reference ? `${documentType} ${reference}` : documentType,
        format,
      });
    } finally {
      setDownloading(false);
    }
  };

  const shareMessage = documentShareService.buildShareMessage({
    documentType,
    reference,
    title: reference ? `${documentType} ${reference}` : undefined,
  });

  const shareFile = async (channel: 'whatsapp' | 'email') => {
    if (downloading) return;
    const subject = reference ? `${documentType} ${reference}` : documentType;
    if (!contentRef?.current) {
      toast.message('No document is ready to share. Nothing was sent.');
      return;
    }
    setDownloading(true);
    try {
      const blob = await exportElementToPdfBlob(contentRef.current, { format });
      const filename = `${documentType}${reference ? `_${reference}` : ''}.pdf`;
      const result = await documentShareService.shareProducedFile({
        blob,
        filename,
        mime: 'application/pdf',
        title: subject,
        text: shareMessage,
        phone: sharePhone,
        channel,
      });
      if (result.plan.action === 'cancelled') toast.message(result.plan.notice);
      else if (result.plan.action === 'rejected') toast.error(result.plan.notice);
      else toast.message(result.plan.notice);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Share failed');
    } finally {
      setDownloading(false);
    }
  };

  const handleWhatsApp = () => {
    void shareFile('whatsapp');
  };

  const handleEmail = () => {
    void shareFile('email');
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        onClick={() => setPreviewOpen(true)}
        variant="outline"
        className="flex items-center gap-2"
      >
        <Eye size={16} />
        Preview
      </Button>
      {showPrint && (
        <Button
          onClick={onPrint}
          className="bg-blue-600 text-white hover:bg-blue-700 flex items-center gap-2"
        >
          <Printer size={16} />
          Print
        </Button>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="outline"
            className="flex items-center gap-2"
            disabled={downloading}
          >
            <Download size={16} />
            {downloading ? 'Preparing…' : 'Share'}
            <ChevronDown size={14} />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuItem onClick={handleDownloadPdf} disabled={downloading}>
            <Download size={14} className="mr-2" />
            Download PDF
          </DropdownMenuItem>
          <DropdownMenuItem onClick={handleWhatsApp}>
            <MessageCircle size={14} className="mr-2" />
            Share via WhatsApp
          </DropdownMenuItem>
          <DropdownMenuItem onClick={handleEmail}>
            <Mail size={14} className="mr-2" />
            Share via Email
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {showClose && onClose && (
        <Button onClick={onClose} variant="secondary" className="flex items-center gap-2">
          <X size={16} />
          Close
        </Button>
      )}

      <PdfPreviewModal
        open={previewOpen}
        onClose={() => setPreviewOpen(false)}
        title={reference ? `${documentType} ${reference}` : documentType}
        documentType={documentType}
        reference={reference}
        format={format}
        thermalPaperSize={format === 'thermal' ? thermalPaperSize : undefined}
        sharePhone={sharePhone}
        cloneFromRef={contentRef}
      />
    </div>
  );
};
