import { useState } from 'react';
import { FileSpreadsheet } from 'lucide-react';
import type { ExportScope } from '../../../../export/types';

export function MobileExcelButton(props: {
  scope: ExportScope | undefined;
  title: string;
  headers: string[];
  rows: (string | number | null | undefined)[][];
  filename: string;
}) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  return (
    <span className="inline-flex items-center gap-1">
      <button
        type="button"
        disabled={busy}
        aria-label="Download Excel"
        className="p-2 hover:bg-white/10 rounded-lg text-white disabled:opacity-60"
        onClick={() => {
          setBusy(true);
          setNote(null);
          void import('../../../../utils/tabularDownload')
            .then(({ downloadMobileTable }) => downloadMobileTable({
              title: props.title,
              headers: props.headers,
              rows: props.rows,
              scope: props.scope,
            }, props.filename, 'xlsx'))
            .then(() => setNote('Excel downloaded'))
            .catch((error: unknown) => {
              setNote(error instanceof Error ? error.message : 'Export failed');
            })
            .finally(() => setBusy(false));
        }}
      >
        <FileSpreadsheet className="w-5 h-5" />
      </button>
      {note ? <span className="text-[10px] text-white/80 max-w-[8rem] truncate">{note}</span> : null}
    </span>
  );
}
