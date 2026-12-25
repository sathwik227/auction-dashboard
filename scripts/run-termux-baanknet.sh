#!/data/data/com.termux/files/usr/bin/bash
set -euo pipefail

LOCK_DIR="${TMPDIR:-$HOME/.cache}/baanknet-sync.lock"
mkdir -p "$(dirname "${LOCK_DIR}")"
if ! mkdir "${LOCK_DIR}" 2>/dev/null; then
  echo "$(date -Is) Another BAANKNET sync is already running; exiting."
  exit 0
fi
trap 'rmdir "${LOCK_DIR}" 2>/dev/null || true' EXIT

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="${HOME}/.config/auction-dashboard.env"
LOG_FILE="${HOME}/baanknet-sync.log"

if [[ -f "${ENV_FILE}" ]]; then
  # shellcheck disable=SC1090
  source "${ENV_FILE}"
fi

cd "${REPO_DIR}"
echo "=== $(date -Is) Starting Termux BAANKNET sync ==="

git fetch origin main || true
if ! git pull --rebase origin main; then
  git checkout --ours data/auctions.json 2>/dev/null || true
  git add data/auctions.json 2>/dev/null || true
  GIT_EDITOR=true git rebase --continue || git rebase --abort || true
fi

"${REPO_DIR}/.venv/bin/python" "${REPO_DIR}/scraper/scraper.py" --baanknet-only

if ! git diff --quiet -- data/auctions.json; then
  git add data/auctions.json
  git commit -m "chore(data): sync BAANKNET listings"
  git push origin main
  echo "=== $(date -Is) Pushed updated BAANKNET data to GitHub ==="
else
  echo "=== $(date -Is) No changes to data/auctions.json ==="
fi

if [[ -f "${LOG_FILE}" ]] && [[ "$(wc -l < "${LOG_FILE}")" -gt 2000 ]]; then
  tail -n 500 "${LOG_FILE}" > "${LOG_FILE}.tmp" && mv "${LOG_FILE}.tmp" "${LOG_FILE}"
fi
