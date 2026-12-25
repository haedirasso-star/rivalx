#!/usr/bin/env bash
# channel_video.sh <video> <folder>: 1080p, 720p and 480p MP4 files that start before they are
# fully loaded. A smaller original is never blown up; phone videos keep their upright shape.
set -euo pipefail
in=$1 out=$2; mkdir -p "$out"
one() { # name, short side, quality, most kbit/s, sound
  ffmpeg -v error -stats_period 60 -y -i "$in" -map 0:v:0 -map 0:a:0? \
    -vf "scale='if(gt(iw,ih),-2,min($2,iw))':'if(gt(iw,ih),min($2,ih),-2)':flags=lanczos,format=yuv420p" -fpsmax 30 \
    -c:v libx264 -preset fast -profile:v high -crf "$3" -maxrate "$4k" -bufsize "$(($4 * 2))k" -g 60 -keyint_min 60 -sc_threshold 0 \
    -c:a aac -b:a "$5k" -ac 2 -movflags +faststart "$out/$1.mp4"
  ffprobe -v error -select_streams v -show_entries stream=width,height,codec_name -show_entries format=duration,size -of csv=p=0 "$out/$1.mp4" | tr '\n' ' '; echo "<- $1"
}
one 1080 1080 21 5000 160
one 720 720 22 2600 128
one 480 480 23 1100 96
