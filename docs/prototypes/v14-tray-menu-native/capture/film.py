"""Put the frames from app.ps1 together at the pace they were shot.

python film.py <film folder> <out.mp4> [gif width]   (needs imageio-ffmpeg)
"""
import pathlib
import subprocess
import sys

import imageio_ffmpeg

folder, out = map(pathlib.Path, sys.argv[1:3])
times = [int(t) for t in (folder / "times.txt").read_text("utf-8-sig").split()]
steps = [b - a for a, b in zip(times, times[1:])] + [400]
reel = folder / "reel.txt"
reel.write_text("".join(f"file '{i:04}.jpg'\nduration {ms / 1000}\n" for i, ms in enumerate(steps)))
run = [imageio_ffmpeg.get_ffmpeg_exe(), "-y", "-loglevel", "error", "-f", "concat", "-i", reel]
subprocess.run([*run, "-vf", "fps=30,format=yuv420p", "-crf", "18", "-preset", "slow", "-movflags", "+faststart", out], check=True)
if len(sys.argv) > 3:
    look = f"fps=20,scale={sys.argv[3]}:-1:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle"
    subprocess.run([*run, "-vf", look, out.with_suffix(".gif")], check=True)
