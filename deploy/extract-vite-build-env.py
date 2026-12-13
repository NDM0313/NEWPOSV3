#!/usr/bin/env python3
"""Copy the Vite build keys out of an env file without printing the anon JWT.

Stdout is only lengths and URLs. The anon key is written to the destination file.
"""
from __future__ import annotations

import sys
from pathlib import Path

WANTED = (
    "VITE_SUPABASE_URL",
    "VITE_SUPABASE_URL_MOBILE",
    "VITE_SUPABASE_ANON_KEY",
    "VITE_DISABLE_REALTIME",
)


def parse_env(text: str) -> dict[str, str]:
    vals: dict[str, str] = {}
    for line in text.splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#") or "=" not in stripped:
            continue
        key, _, value = stripped.partition("=")
        key = key.strip()
        if key not in WANTED:
            continue
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in {'"', "'"}:
            value = value[1:-1]
        vals[key] = value
    return vals


def main() -> int:
    if len(sys.argv) != 3:
        print("usage: extract-vite-build-env.py SRC DEST", file=sys.stderr)
        return 2
    src = Path(sys.argv[1])
    dest = Path(sys.argv[2])
    vals = parse_env(src.read_text(encoding="utf-8"))
    missing = [key for key in ("VITE_SUPABASE_URL", "VITE_SUPABASE_ANON_KEY") if not vals.get(key)]
    if missing:
        print("missing " + ",".join(missing), file=sys.stderr)
        return 1
    vals.setdefault("VITE_SUPABASE_URL_MOBILE", "https://supabase.dincouture.pk")
    vals.setdefault("VITE_DISABLE_REALTIME", "true")
    dest.write_text("".join(f"{key}={vals[key]}\n" for key in WANTED), encoding="utf-8")
    dest.chmod(0o600)
    print(f"anon_len={len(vals['VITE_SUPABASE_ANON_KEY'])}")
    print(f"url={vals['VITE_SUPABASE_URL']}")
    print(f"mobile_url={vals['VITE_SUPABASE_URL_MOBILE']}")
    print(f"disable_realtime={vals['VITE_DISABLE_REALTIME']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
