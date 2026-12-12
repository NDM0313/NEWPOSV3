#!/usr/bin/env bash
# Prints an append-only block for the live daily_backup.sh. Does not install it.
set -euo pipefail
if [ "${1:-}" = "--install" ] || [ "${ERP_DAILY_BACKUP_EXTEND_APPROVED:-}" = "YES" ]; then
  echo "REFUSED: this file never edits crontab, rclone, or /home/ndm313/m70q/scripts/daily_backup.sh." >&2
  echo "Apply the printed block only after a separate owner approval, on the server, by editing that script in place." >&2
  exit 2
fi
cat <<'EOF'
# --- proposed append for /home/ndm313/m70q/scripts/daily_backup.sh ---
# Place after the existing pg_dump -Fc calls and before rclone.
# Do not add a cron line. Do not include raw-studio-assets.
# Requires owner approval. Not enabled.

docker exec supabase-db pg_dumpall -U postgres --roles-only > "$WORKDIR/roles.sql"

STORAGE_ROOT=/home/ndm313/m70q/supabase/docker/volumes/storage
CRITICAL_BUCKETS="payment-attachments sale-attachments product-images expense-receipts purchase-attachments rental-attachments fx-attachments company-logos"
tar -C "$STORAGE_ROOT" -czf "$WORKDIR/erp_critical_storage.tar.gz" $CRITICAL_BUCKETS

# Encryption is a separate approval. Do not put a passphrase here.
# gpg --encrypt --recipient "$ERP_BACKUP_GPG_RECIPIENT" -o "$ARCHIVE.gpg" "$ARCHIVE"
# rclone copy "$ARCHIVE.gpg" bunny-backups:
# Retention stays Bunny 7 daily / 4 weekly / 3 monthly until the owner changes it.
EOF
echo "Printed only. Nothing was installed."
