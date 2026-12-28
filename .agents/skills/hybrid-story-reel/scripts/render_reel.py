#!/usr/bin/env python3
"""
Reusable build pipeline for the hybrid-story-reel skill.

Renders a 1080x1920 (9:16), 30 fps, max 60 s vertical Reel from:
  - voiceover.mp3 / voiceover.wav
  - script.json (scenes, shot-director camera moves, word-level caption timestamps)
  - optional assets/characters/*.png, assets/bgm/*.mp3|wav, assets/sfx/whoosh.wav & pop.wav

Pipeline:
  1. Auto-trim leading/trailing dead air from voiceover via FFmpeg (optional).
  2. Resolve duration (capped at 60.0 s) and synthesize procedural whoosh/pop SFX if absent.
  3. Capture deterministic 1080x1920@30fps frames via headless Chromium (Playwright).
  4. Mix voiceover + BGM (ducked -18 dB under speech + smooth fade-out) + SFX via FFmpeg.
  5. Encode H.264/AAC output.mp4 (+faststart).
"""

from __future__ import annotations

import argparse
import functools
import http.server
import json
import math
import random
import shutil
import socketserver
import struct
import subprocess
import sys
import tempfile
import threading
import wave
from pathlib import Path
from typing import Any

SKILL_DIR = Path(__file__).resolve().parent.parent
TEMPLATE_DIR = SKILL_DIR / "template"
DEFAULT_ASSETS_DIR = SKILL_DIR / "assets"

MAX_DURATION_SEC = 60.0
DEFAULT_WIDTH = 1080
DEFAULT_HEIGHT = 1920
DEFAULT_FPS = 30


def require_binary(name: str) -> None:
    if shutil.which(name) is None:
        raise RuntimeError(f"Required binary not found on PATH: {name}")


def run_cmd(cmd: list[str], desc: str) -> None:
    proc = subprocess.run(cmd, capture_output=True, text=True)
    if proc.returncode != 0:
        raise RuntimeError(f"{desc} failed (exit {proc.returncode}):\n{proc.stderr.strip()}")


def probe_duration(path: Path) -> float:
    proc = subprocess.run(
        [
            "ffprobe",
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "default=noprint_wrappers=1:nokey=1",
            str(path),
        ],
        capture_output=True,
        text=True,
    )
    if proc.returncode != 0:
        raise RuntimeError(f"ffprobe failed on {path}: {proc.stderr.strip()}")
    return float(proc.stdout.strip())


def prepare_voiceover(src: Path, dest: Path, trim_silence: bool) -> float:
    if not src.exists():
        raise FileNotFoundError(f"Voiceover file not found: {src}")

    if trim_silence:
        # Trim leading/trailing dead air safely without clipping soft word starts
        af = (
            "silenceremove=start_periods=1:start_duration=0.12:start_threshold=-45dB,"
            "areverse,"
            "silenceremove=start_periods=1:start_duration=0.18:start_threshold=-45dB,"
            "areverse"
        )
        run_cmd(
            ["ffmpeg", "-y", "-i", str(src), "-af", af, "-ar", "48000", "-ac", "2", str(dest)],
            "Trimming voiceover dead air",
        )
    else:
        run_cmd(
            ["ffmpeg", "-y", "-i", str(src), "-ar", "48000", "-ac", "2", str(dest)],
            "Normalizing voiceover sample rate",
        )

    dur = probe_duration(dest)
    if dur <= 0.1:
        raise RuntimeError("Prepared voiceover is empty or shorter than 0.1s.")
    return min(dur, MAX_DURATION_SEC)


def generate_whoosh_wav(path: Path, sample_rate: int = 48000, duration: float = 0.28) -> None:
    """Synthesize a soft airy whoosh sweep for scene cuts (zero external deps)."""
    rng = random.Random(42)
    n = int(sample_rate * duration)
    prev = 0.0
    frames = bytearray()
    for i in range(n):
        u = i / max(1, n - 1)
        env = math.sin(u * math.pi) ** 1.8
        # Simple low-pass filter sweeping upward then softening
        alpha = 0.06 + 0.34 * math.sin(u * math.pi)
        noise = rng.uniform(-1.0, 1.0)
        prev = prev + alpha * (noise - prev)
        val = max(-1.0, min(1.0, prev * env * 0.55))
        frames.extend(struct.pack("<h", int(val * 32767)))

    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(bytes(frames))


def generate_pop_wav(path: Path, sample_rate: int = 48000, duration: float = 0.09) -> None:
    """Synthesize a light UI pop/click for emphasis words (zero external deps)."""
    n = int(sample_rate * duration)
    phase = 0.0
    frames = bytearray()
    for i in range(n):
        u = i / max(1, n - 1)
        freq = 760.0 - 460.0 * (u ** 0.7)
        phase += 2.0 * math.pi * freq / sample_rate
        env = (1.0 - u) ** 2.6 * min(1.0, u * 18.0)
        val = max(-1.0, min(1.0, math.sin(phase) * env * 0.45))
        frames.extend(struct.pack("<h", int(val * 32767)))

    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(bytes(frames))


def collect_sfx_events(script: dict[str, Any], duration: float) -> list[tuple[str, float]]:
    events: list[tuple[str, float]] = []
    # Whoosh on scene cuts after t=0
    for idx, scene in enumerate(script.get("scenes", [])):
        t = float(scene.get("start", 0.0))
        if idx > 0 and 0.0 < t < duration - 0.1 and scene.get("sfx", "whoosh") == "whoosh":
            events.append(("whoosh", t))
    # Pop on explicit sfxCues (caption-free mode) or emphasis entries in legacy captions[]
    last_pop = -10.0
    for cue in script.get("sfxCues", []):
        kind = cue.get("kind", "pop")
        t = float(cue.get("time", cue.get("start", 0.0)))
        if 0.0 <= t < duration - 0.08 and (kind != "pop" or (t - last_pop) >= 0.45):
            events.append((kind, t))
            if kind == "pop":
                last_pop = t
    for cap in script.get("captions", []):
        if cap.get("emphasis"):
            t = float(cap.get("start", 0.0))
            if 0.0 <= t < duration - 0.08 and (t - last_pop) >= 0.45:
                events.append(("pop", t))
                last_pop = t
    return events


def build_audio_mix(
    voiceover_wav: Path,
    out_audio_wav: Path,
    duration: float,
    bgm_path: Path | None,
    bgm_duck_db: float,
    fade_out: float,
    sfx_events: list[tuple[str, float]],
    whoosh_wav: Path,
    pop_wav: Path,
) -> None:
    inputs: list[str] = ["-i", str(voiceover_wav)]
    filter_parts: list[str] = []
    mix_labels: list[str] = []

    # Input 0: voiceover trimmed strictly to duration
    filter_parts.append(
        f"[0:a]atrim=0:{duration:.3f},asetpts=PTS-STARTPTS,volume=1.0[vo]"
    )
    mix_labels.append("[vo]")
    next_idx = 1

    if bgm_path and bgm_path.exists():
        inputs.extend(["-stream_loop", "-1", "-i", str(bgm_path)])
        fade_start = max(0.0, duration - fade_out)
        # Keep BGM at the target ducked level (-18 dB default) with smooth end fade-out
        filter_parts.append(
            f"[{next_idx}:a]atrim=0:{duration:.3f},asetpts=PTS-STARTPTS,"
            f"volume={bgm_duck_db:.2f}dB,"
            f"afade=t=in:st=0:d=0.6,"
            f"afade=t=out:st={fade_start:.3f}:d={fade_out:.3f}[bgm]"
        )
        mix_labels.append("[bgm]")
        next_idx += 1

    for kind, t_sec in sfx_events:
        sfx_file = whoosh_wav if kind == "whoosh" else pop_wav
        gain_db = -10.0 if kind == "whoosh" else -12.0
        delay_ms = max(0, int(round(t_sec * 1000.0)))
        inputs.extend(["-i", str(sfx_file)])
        lbl = f"sfx{next_idx}"
        filter_parts.append(
            f"[{next_idx}:a]volume={gain_db:.1f}dB,adelay={delay_ms}|{delay_ms},apad[{lbl}]"
        )
        mix_labels.append(f"[{lbl}]")
        next_idx += 1

    n_mix = len(mix_labels)
    filter_parts.append(
        f"{''.join(mix_labels)}amix=inputs={n_mix}:duration=first:dropout_transition=0:normalize=0,"
        f"atrim=0:{duration:.3f},alimiter=limit=0.95[aout]"
    )

    cmd = [
        "ffmpeg",
        "-y",
        *inputs,
        "-filter_complex",
        ";".join(filter_parts),
        "-map",
        "[aout]",
        "-ar",
        "48000",
        "-ac",
        "2",
        str(out_audio_wav),
    ]
    run_cmd(cmd, "Mixing voiceover, BGM, and SFX")


class _QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format: str, *args: Any) -> None:
        pass


def start_static_server(directory: Path) -> tuple[socketserver.TCPServer, int]:
    handler = functools.partial(_QuietHandler, directory=str(directory))
    server = socketserver.TCPServer(("127.0.0.1", 0), handler)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server, port


def launch_args(use_gpu: bool) -> list[str]:
    if use_gpu:
        return [
            "--use-gl=angle",
            "--use-angle=egl",
            "--enable-webgl",
            "--ignore-gpu-blocklist",
            "--disable-gpu-vsync",
        ]
    return [
        "--use-gl=angle",
        "--use-angle=swiftshader",
        "--enable-unsafe-swiftshader",
        "--ignore-gpu-blocklist",
        "--disable-gpu-vsync",
    ]


def capture_preview_stills(
    serve_dir: Path,
    script: dict[str, Any],
    preview_dir: Path,
    times: list[float],
    width: int,
    height: int,
    use_gpu: bool = False,
) -> list[Path]:
    from playwright.sync_api import sync_playwright

    preview_dir.mkdir(parents=True, exist_ok=True)
    server, port = start_static_server(serve_dir)
    url = f"http://127.0.0.1:{port}/index.html"
    saved: list[Path] = []
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True, args=launch_args(use_gpu))
            page = browser.new_page(viewport={"width": width, "height": height}, device_scale_factor=1)
            errors: list[str] = []
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.on(
                "console",
                lambda m: errors.append(f"CONSOLE {m.type}: {m.text}") if m.type == "error" else None,
            )
            page.add_init_script("window.__MANUAL_INIT__ = true;")
            page.goto(url, wait_until="networkidle", timeout=60000)
            page.evaluate("async (cfg) => { await window.__initReel(cfg); }", script)
            page.wait_for_function("() => window.__reelReady === true", timeout=30000)

            for idx, t in enumerate(times, 1):
                page.evaluate("(ts) => window.__setFrame(ts)", t)
                out = preview_dir / f"preview_{idx:02d}.png"
                page.screenshot(path=str(out), timeout=30000)
                saved.append(out)
                print(f"[hybrid-story-reel] Preview {out.name} @ t={t:.2f}s")

            browser.close()
            if errors:
                raise RuntimeError("Browser errors during preview capture:\n" + "\n".join(errors))
    finally:
        server.shutdown()
        server.server_close()
    return saved


def capture_frames(
    serve_dir: Path,
    script: dict[str, Any],
    frames_dir: Path,
    width: int,
    height: int,
    fps: int,
    duration: float,
    use_gpu: bool = False,
) -> int:
    try:
        from playwright.sync_api import sync_playwright
    except ImportError as exc:
        raise RuntimeError(
            "Playwright is required for headless frame capture.\n"
            "Install it with: pip install playwright && playwright install chromium"
        ) from exc

    total_frames = max(1, int(math.ceil(duration * fps)))
    server, port = start_static_server(serve_dir)
    url = f"http://127.0.0.1:{port}/index.html"

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True, args=launch_args(use_gpu))
            page = browser.new_page(viewport={"width": width, "height": height}, device_scale_factor=1)
            page.add_init_script("window.__MANUAL_INIT__ = true;")
            page.goto(url, wait_until="networkidle", timeout=60000)
            page.evaluate("async (cfg) => { await window.__initReel(cfg); }", script)
            page.wait_for_function("() => window.__reelReady === true", timeout=30000)

            for i in range(total_frames):
                t = min(duration, i / fps)
                page.evaluate("(ts) => window.__setFrame(ts)", t)
                frame_path = frames_dir / f"frame_{i:05d}.png"
                page.screenshot(path=str(frame_path), timeout=30000)

            browser.close()
    finally:
        server.shutdown()
        server.server_close()

    return total_frames


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Render a 1080x1920 caption-free 3D cel-shaded explainer Reel (output.mp4)."
    )
    parser.add_argument("--voiceover", default=None, help="Path to voiceover.mp3 or voiceover.wav (required for full render)")
    parser.add_argument("--script", required=True, help="Path to script.json storyboard")
    parser.add_argument("--output", default="output.mp4", help="Output MP4 path (default: output.mp4)")
    parser.add_argument("--bgm", default=None, help="Optional background music track (.mp3 or .wav)")
    parser.add_argument("--assets-dir", default=str(DEFAULT_ASSETS_DIR), help="Assets folder containing characters/, bgm/, sfx/")
    parser.add_argument("--bgm-duck-db", type=float, default=None, help="BGM level under speech in dB (default: -18)")
    parser.add_argument("--fade-out", type=float, default=None, help="BGM end fade-out duration in seconds (default: 2.0)")
    parser.add_argument("--no-trim-silence", action="store_true", help="Keep leading/trailing silence in voiceover")
    parser.add_argument("--no-sfx", action="store_true", help="Disable whoosh and pop SFX cues")
    parser.add_argument("--gpu", action="store_true", help="Use hardware EGL WebGL (recommended on Google Colab T4 GPU)")
    parser.add_argument("--preview-times", default=None, help="Comma-separated timestamps in seconds to render still previews only (e.g. 1.2,19.4,26.8)")
    parser.add_argument("--preview-dir", default=".", help="Directory for preview_01.png, preview_02.png, ...")
    args = parser.parse_args()

    script_path = Path(args.script).resolve()
    if not script_path.exists():
        raise FileNotFoundError(f"script.json not found: {script_path}")
    script = json.loads(script_path.read_text(encoding="utf-8"))

    meta = script.get("meta", {})
    width = int(meta.get("width", DEFAULT_WIDTH))
    height = int(meta.get("height", DEFAULT_HEIGHT))
    fps = int(meta.get("fps", DEFAULT_FPS))

    assets_dir = Path(args.assets_dir).resolve()

    # Fast still-preview mode (does not run FFmpeg or full video render)
    if args.preview_times:
        times = [float(x.strip()) for x in args.preview_times.split(",") if x.strip()]
        with tempfile.TemporaryDirectory(prefix="hybrid_reel_preview_") as tmp:
            serve_dir = Path(tmp) / "web"
            serve_dir.mkdir()
            for fname in ("index.html", "scene.js"):
                shutil.copy2(TEMPLATE_DIR / fname, serve_dir / fname)
            if assets_dir.exists():
                shutil.copytree(assets_dir, serve_dir / "assets", dirs_exist_ok=True)
            capture_preview_stills(
                serve_dir=serve_dir,
                script=script,
                preview_dir=Path(args.preview_dir).resolve(),
                times=times,
                width=width,
                height=height,
                use_gpu=args.gpu,
            )
        return 0

    if not args.voiceover:
        raise ValueError("--voiceover is required when rendering full output.mp4")

    require_binary("ffmpeg")
    require_binary("ffprobe")

    bgm_duck_db = float(args.bgm_duck_db if args.bgm_duck_db is not None else meta.get("bgmDuckDb", -18.0))
    fade_out = float(args.fade_out if args.fade_out is not None else meta.get("fadeOut", 2.0))

    bgm_path: Path | None = None
    if args.bgm:
        bgm_path = Path(args.bgm).resolve()
    elif meta.get("bgm"):
        bgm_path = (script_path.parent / meta["bgm"]).resolve()
        if not bgm_path.exists():
            bgm_path = (assets_dir / "bgm" / meta["bgm"]).resolve()

    output_path = Path(args.output).resolve()
    output_path.parent.mkdir(parents=True, exist_ok=True)

    with tempfile.TemporaryDirectory(prefix="hybrid_reel_") as tmp:
        tmp_dir = Path(tmp)
        serve_dir = tmp_dir / "web"
        frames_dir = tmp_dir / "frames"
        serve_dir.mkdir()
        frames_dir.mkdir()

        # Copy template files and optional assets into temp web root
        for fname in ("index.html", "scene.js"):
            shutil.copy2(TEMPLATE_DIR / fname, serve_dir / fname)
        if assets_dir.exists():
            shutil.copytree(assets_dir, serve_dir / "assets", dirs_exist_ok=True)

        # 1. Prepare voiceover & resolve duration (<= 60s)
        vo_wav = tmp_dir / "voiceover.wav"
        vo_dur = prepare_voiceover(
            Path(args.voiceover).resolve(), vo_wav, trim_silence=not args.no_trim_silence
        )
        duration = min(vo_dur, MAX_DURATION_SEC)
        print(f"[hybrid-story-reel] Duration: {duration:.2f}s @ {width}x{height}, {fps} fps")

        # 2. Resolve or synthesize SFX
        whoosh_wav = assets_dir / "sfx" / "whoosh.wav"
        pop_wav = assets_dir / "sfx" / "pop.wav"
        if not whoosh_wav.exists():
            whoosh_wav = tmp_dir / "whoosh.wav"
            generate_whoosh_wav(whoosh_wav)
        if not pop_wav.exists():
            pop_wav = tmp_dir / "pop.wav"
            generate_pop_wav(pop_wav)

        sfx_events = [] if args.no_sfx else collect_sfx_events(script, duration)

        # 3. Mix audio via FFmpeg
        mixed_wav = tmp_dir / "mixed_audio.wav"
        build_audio_mix(
            voiceover_wav=vo_wav,
            out_audio_wav=mixed_wav,
            duration=duration,
            bgm_path=bgm_path,
            bgm_duck_db=bgm_duck_db,
            fade_out=fade_out,
            sfx_events=sfx_events,
            whoosh_wav=whoosh_wav,
            pop_wav=pop_wav,
        )

        # 4. Capture frames via headless Chromium (Playwright)
        mode_label = "GPU (EGL)" if args.gpu else "CPU (SwiftShader)"
        print(f"[hybrid-story-reel] Capturing frames via Playwright [{mode_label}]...")
        total_frames = capture_frames(
            serve_dir, script, frames_dir, width, height, fps, duration, use_gpu=args.gpu
        )
        print(f"[hybrid-story-reel] Captured {total_frames} frames.")

        # 5. Stitch frames + mixed audio into output.mp4
        run_cmd(
            [
                "ffmpeg",
                "-y",
                "-framerate",
                str(fps),
                "-i",
                str(frames_dir / "frame_%05d.png"),
                "-i",
                str(mixed_wav),
                "-c:v",
                "libx264",
                "-preset",
                "medium",
                "-crf",
                "19",
                "-pix_fmt",
                "yuv420p",
                "-r",
                str(fps),
                "-c:a",
                "aac",
                "-b:a",
                "192k",
                "-shortest",
                "-movflags",
                "+faststart",
                str(output_path),
            ],
            "Encoding final output.mp4",
        )

    print(f"[hybrid-story-reel] Done -> {output_path}")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as err:
        print(f"ERROR: {err}", file=sys.stderr)
        raise SystemExit(1)
