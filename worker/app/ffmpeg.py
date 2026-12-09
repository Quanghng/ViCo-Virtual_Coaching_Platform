"""Async FFmpeg/FFprobe wrappers.

Input is attacker-supplied media: arguments are always passed as a list
(never a shell string) and every process runs under a hard timeout.
"""

import asyncio
import json
import logging
from dataclasses import dataclass
from pathlib import Path

from app.config import settings

logger = logging.getLogger(__name__)


# Only real video containers: auto-detected playlist/concat inputs would make
# ffmpeg open other files named inside an attacker-supplied upload.
_INPUT_FORMATS = ["-format_whitelist", "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi"]


class FFmpegError(RuntimeError):
    pass


@dataclass(slots=True)
class MediaProbe:
    duration_seconds: float
    width: int | None
    height: int | None
    has_video: bool


async def _run(args: list[str], timeout: int) -> tuple[int, bytes, bytes]:
    process = await asyncio.create_subprocess_exec(
        *args,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    try:
        stdout, stderr = await asyncio.wait_for(process.communicate(), timeout)
    except asyncio.TimeoutError:
        process.kill()
        await process.wait()
        raise FFmpegError(f"{args[0]} timed out after {timeout}s") from None
    return process.returncode or 0, stdout, stderr


async def probe(source: Path) -> MediaProbe:
    code, stdout, stderr = await _run(
        [
            settings.FFPROBE_BIN,
            "-v",
            "error",
            "-show_entries",
            "format=duration:stream=codec_type,width,height",
            "-of",
            "json",
            *_INPUT_FORMATS,
            str(source),
        ],
        timeout=60,
    )
    if code != 0:
        raise FFmpegError(f"ffprobe failed: {stderr.decode(errors='replace')[:200]}")

    try:
        parsed = json.loads(stdout)
        duration = float(parsed["format"]["duration"])
    except (json.JSONDecodeError, KeyError, TypeError, ValueError) as exc:
        raise FFmpegError("ffprobe returned no usable duration") from exc

    video = next(
        (s for s in parsed.get("streams", []) if s.get("codec_type") == "video"),
        None,
    )
    return MediaProbe(
        duration_seconds=duration,
        width=video.get("width") if video else None,
        height=video.get("height") if video else None,
        has_video=video is not None,
    )


async def transcode_hls(source: Path, output_dir: Path) -> Path:
    playlist = output_dir / "index.m3u8"
    code, _, stderr = await _run(
        [
            settings.FFMPEG_BIN,
            "-nostdin",
            "-y",
            *_INPUT_FORMATS,
            "-i",
            str(source),
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            "-crf",
            "23",
            "-profile:v",
            "main",
            "-pix_fmt",
            "yuv420p",
            "-vf",
            f"scale=-2:{settings.HLS_TARGET_HEIGHT}",
            "-c:a",
            "aac",
            "-b:a",
            "128k",
            "-hls_time",
            str(settings.HLS_SEGMENT_SECONDS),
            "-hls_playlist_type",
            "vod",
            "-hls_segment_filename",
            str(output_dir / "seg_%03d.ts"),
            str(playlist),
        ],
        timeout=settings.WORKER_FFMPEG_TIMEOUT_SECONDS,
    )
    if code != 0:
        raise FFmpegError(f"ffmpeg failed: {stderr.decode(errors='replace')[:200]}")
    return playlist


async def extract_thumbnail(
    source: Path, destination: Path, duration_seconds: float
) -> Path:
    seek = "1" if duration_seconds > 1.5 else "0"
    code, _, stderr = await _run(
        [
            settings.FFMPEG_BIN,
            "-nostdin",
            "-y",
            "-ss",
            seek,
            *_INPUT_FORMATS,
            "-i",
            str(source),
            "-frames:v",
            "1",
            "-vf",
            f"scale=-2:{settings.THUMBNAIL_HEIGHT}",
            str(destination),
        ],
        timeout=60,
    )
    if code != 0:
        raise FFmpegError(
            f"thumbnail extraction failed: {stderr.decode(errors='replace')[:200]}"
        )
    return destination
