"""Encode only after each 30 s take is complete. Input frames stay outside public/."""
from pathlib import Path
from subprocess import run, PIPE
import argparse
import json
import re
import shutil

CUTS = [
    ("01", "06m", "0,6 м — это много?", 94),
    ("02", "flight", "Куда поехать с доской?", 64),
    ("03", "beaches", "За соседним мысом", 808),
    ("04", "day", "Утром или вечером?", 1488),
    ("05", "depth", "Где ломается волна?", 697),
]


def encode(ff, folder, export, phase, selected):
    def cmd(*args, capture=False, level="error"):
        return run([ff, "-hide_banner", "-nostdin", "-loglevel", level, "-y", *map(str, args)],
                   check=True, stderr=PIPE if capture else None, text=True)
    export.mkdir(exist_ok=True, parents=True)
    for num, name, title, thumbnail in CUTS:
        if num not in selected:
            continue
        take = folder / num
        prefix = "Waveorbis-" + num + "-" + name
        vid = folder / (num + "-silent.mp4")
        final = export / (prefix + ".mp4")
        print(prefix, phase, flush=True)
        if phase in ("all", "video"):
            assert all((take / f"{i:05d}.jpg").is_file() for i in range(1800))
            cmd("-framerate", 60, "-f", "image2", "-i", take / "%05d.jpg", "-frames:v", 1800,
                "-vf", "scale=in_color_matrix=bt601:out_color_matrix=bt709:in_range=pc:out_range=tv,format=yuv420p",
                "-c:v", "libx264", "-threads", 6, "-preset", "slow", "-profile:v", "high", "-level", "4.2",
                "-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
                "-g", 120, "-crf", 16.8, "-maxrate", "19M", "-bufsize", "30M", "-an", vid)
        if phase in ("all", "audio"):
            wav = folder / (num + ".wav")
            stats = cmd("-i", wav, "-af", "loudnorm=I=-16:LRA=10:TP=-1.6:print_format=json",
                        "-f", "null", "-", capture=True, level="info").stderr
            loud = json.loads(re.search(r'\{[^}]*"input_i"[^}]*\}', stats)[0])
            gain = min(-16-float(loud["input_i"]), -1.6-float(loud["input_tp"]))
            print("  input LUFS", loud["input_i"], "true peak", loud["input_tp"], "gain dB", round(gain, 2), flush=True)
            cmd("-i", vid, "-i", wav, "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy", "-c:a", "aac",
                "-b:a", "192k", "-ar", 48000, "-ac", 2, "-af", f"volume={gain:.2f}dB", "-t", "30",
                "-metadata", "title=Waveorbis · "+title, "-metadata", "comment=3D-модель. Пример прогноза для пляжей Таиланда.",
                "-movflags", "+faststart", final)
            cmd("-ss", str(thumbnail/60), "-i", final, "-frames:v", "1", "-q:v", 2,
                "-vf", "scale=648:-2", export / (prefix + ".jpg"))


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("work", type=Path)
    p.add_argument("output", type=Path)
    p.add_argument("--ffmpeg", default=shutil.which("ffmpeg"))
    p.add_argument("--phase", choices=["all", "video", "audio"], default="all")
    p.add_argument("--select", default="01,02,03,04,05")
    options = p.parse_args()
    if not options.ffmpeg:
        from imageio_ffmpeg import get_ffmpeg_exe
        options.ffmpeg = get_ffmpeg_exe()
    encode(options.ffmpeg, options.work, options.output, options.phase, options.select.split(","))
