#!/usr/bin/env python3
"""SKETCHBOOK -> The Deck Host (desk window)."""

from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

PROD = Path(__file__).resolve().parent
SYS = PROD / "skb_sys"
# prod -> SKETCHBOOK -> Maker_CC -> the ROM collection root (three levels up)
DECK = PROD.parents[2] / "Maker_CC" / "ROM_DECK" / "shell" / "deck_host.py"
PORT = os.environ.get("SKB_PORT", "43251")
URL = f"http://127.0.0.1:{PORT}/"
HEALTH = f"http://127.0.0.1:{PORT}/api/health"


def main() -> int:
    if not (SYS / "server.py").is_file():
        print("server missing", file=sys.stderr)
        return 1
    if not DECK.is_file():
        print(f"Deck Host missing: {DECK}", file=sys.stderr)
        return 1
    cmd = [
        sys.executable,
        str(DECK),
        "--title",
        "SKETCHBOOK",
        "--profile",
        "desk",
        "--width",
        os.environ.get("SKB_WIDTH", "1100"),
        "--height",
        os.environ.get("SKB_HEIGHT", "760"),
        "--url",
        URL,
        "--health",
        HEALTH,
        "--health-timeout",
        "20",
        "--spawn",
        f"{sys.executable} server.py",
        "--spawn-cwd",
        str(SYS),
    ]
    print("SKETCHBOOK · cc.skb · Deck Host")
    print(f"  url: {URL}")
    return subprocess.call(cmd)


if __name__ == "__main__":
    raise SystemExit(main())
