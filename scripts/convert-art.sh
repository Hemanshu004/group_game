#!/bin/bash
# Re-make the small .webp copies the game loads from the .png character art.
# Needs cwebp (brew install webp). Run: bash scripts/convert-art.sh
set -e
cd "$(dirname "$0")/../public/assets/characters"
for f in *.png; do
  cwebp -quiet -q 85 -alpha_q 90 "$f" -o "${f%.png}.webp"
  echo "made ${f%.png}.webp"
done
