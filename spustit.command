#!/bin/bash
# Spustí Lyrics Generator na http://localhost:5173 (so zarovnaním textu cez AI).
# Prvé spustenie pripraví prostredie .venv a stiahne AI balíky.
cd "$(dirname "$0")" || exit 1
if ! .venv/bin/python -c "import stable_whisper, demucs" 2>/dev/null; then
  PY="$(command -v /opt/homebrew/bin/python3 || command -v python3)"
  if ! "$PY" -c "import sys; sys.exit(sys.version_info < (3, 12))" 2>/dev/null; then
    echo "Treba Python 3.12 alebo novší. Nainštaluj ho príkazom: brew install python"
    read -n 1 -s -r -p "Stlač kláves na zatvorenie."
    exit 1
  fi
  echo "Pripravujem AI prostredie (len prvýkrát, chvíľu to potrvá)…"
  "$PY" -m venv --clear .venv && .venv/bin/python -m pip install -q -r requirements-mac.txt \
    || echo "AI sa nepodarilo nainštalovať. Appka pôjde, len bez rozpoznávania."
fi
if [ -x .venv/bin/python ]; then exec .venv/bin/python server.py --open; fi
exec python3 server.py --open
