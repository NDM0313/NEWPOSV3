#!/usr/bin/env bash
# Refuses to create the isolated staging stack unless the owner set the approval flag.
set -euo pipefail
if [ "${ERP_ISOLATED_STAGING_APPROVED:-}" != "YES" ]; then
  echo "REFUSED: isolated staging is not approved. See docs/safety/ISOLATED_STAGING_PLAN.md" >&2
  exit 2
fi
echo "REFUSED: this copy does not start containers. Review the compose file on the target host first." >&2
exit 2
