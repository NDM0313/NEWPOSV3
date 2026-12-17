/** Strip characters that break downloads or path tricks. */
export function safeExportBasename(base: string): string {
  const clean = String(base || 'report')
    .replace(/[\\/:*?"<>|\u0000-\u001F]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^\.+/, '')
    .replace(/^_+/, '')
    .replace(/[. ]+$/g, '')
    .slice(0, 80);
  return clean || 'report';
}

export function safeExportFilename(base: string, ext: string, date = new Date()): string {
  const day = date.toISOString().slice(0, 10);
  const e = ext.replace(/^\./, '').replace(/[^a-z0-9]/gi, '') || 'bin';
  return `${safeExportBasename(base)}_${day}.${e}`;
}

export function safeSheetName(name: string): string {
  const clean = String(name || 'Report')
    .replace(/[\\/*?:\[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 31);
  return clean || 'Report';
}
