#!/usr/bin/env bash
# npm run voices
#
# Turns voice clips in public/assets/voices/ that are NOT mp3 yet (.opus .ogg .oga .m4a .wav .webm .aac)
# into game-ready MP3s with the same name:
#   trims silence at the start and end, normalises loudness, caps at 4 s, mono 44.1 kHz MP3.
# The original is moved to voices-src/ (outside public/, so it is never served).
#
#   npm run voices            convert the new non-mp3 clips (existing .mp3 files are left alone)
#   npm run voices -- --all   also re-clean the existing .mp3 clips in place
#
# Names: <character>_<category>.<ext>, e.g. aarya_tap.opus, aarya_battle_3.m4a
#   characters: hemanshu shailendra kanishka aarya nirmal subhash
#   categories: tap drop ability win defeat battle_1 battle_2 … (any number of battle_N)
# Needs ffmpeg:  brew install ffmpeg   (Windows: winget install ffmpeg)
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DIR="$ROOT/public/assets/voices"
SRC="$ROOT/voices-src"
ALL=0
[[ "${1:-}" == "--all" ]] && ALL=1

if ! command -v ffmpeg >/dev/null 2>&1; then
  echo "ffmpeg is not installed. Install it first:  brew install ffmpeg" >&2
  exit 1
fi

FILTER="silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.05,areverse,\
silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.1,areverse,\
loudnorm=I=-16:TP=-1.5:LRA=11,atrim=0:4,afade=t=out:st=3.85:d=0.15"

clean() { # $1 = input, $2 = output mp3
  ffmpeg -nostdin -loglevel error -y -i "$1" -af "$FILTER" -ac 1 -ar 44100 -c:a libmp3lame -b:a 80k "$2"
}

mkdir -p "$SRC"
shopt -s nullglob nocaseglob
n=0
for f in "$DIR"/*.{opus,ogg,oga,m4a,wav,webm,aac}; do
  name="$(basename "${f%.*}" | tr '[:upper:] ' '[:lower:]_')"
  out="$DIR/$name.mp3"
  echo "→ $(basename "$f")  →  $name.mp3"
  clean "$f" "$out"
  mv "$f" "$SRC/"
  n=$((n + 1))
done
if [[ $ALL == 1 ]]; then
  for f in "$DIR"/*.mp3; do
    echo "↻ $(basename "$f")"
    tmp="$(mktemp -t voice).mp3"
    clean "$f" "$tmp"
    cp "$f" "$SRC/"
    mv "$tmp" "$f"
    n=$((n + 1))
  done
fi
echo "Done: $n clip(s). Originals are in voices-src/. Reload the game to hear them."
