"""Independent, bounded print archive. Never issues printer commands."""
from __future__ import annotations

import json
import re
import shutil
import subprocess
import threading
import time
import uuid
import zipfile
from pathlib import Path

from webapp.experiments import DATA_DIR

ROOT = DATA_DIR / "print-archive"
MAX_FRAMES = 3600
MAX_BYTES = 256 * 1024 * 1024
MIN_FREE = 512 * 1024 * 1024
FILES = {"metadata.json", "print.gcode", "timelapse.mp4", "frames.zip", "preview.jpg"}


def _save_json(path, data):
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, indent=2), encoding="utf-8")
    tmp.replace(path)


class PrintArchive:
    def __init__(self, *, filename, gcode, settings, record_camera, interval, capture):
        self.id = time.strftime("%Y%m%d-%H%M%S", time.gmtime()) + "-" + uuid.uuid4().hex[:8]
        self.directory = ROOT / self.id
        self.gcode = gcode
        self.capture = capture
        self.done = threading.Event()
        self.final = None
        self.meta = {"id": self.id, "filename": filename, "started_at_unix": time.time(),
                     "settings": settings, "camera_requested": record_camera,
                     "interval_seconds": interval, "playback_fps": 24,
                     "frame_count": 0, "recording_status": "STARTING", "print_state": "STARTING"}

    def start(self):
        threading.Thread(target=self._run, name="print-archive-" + self.id, daemon=True).start()

    def finish(self, final):
        self.final = final
        self.done.set()

    def _write(self):
        _save_json(self.directory / "metadata.json", self.meta)

    def _run(self):
        frames = self.directory / "frames"
        try:
            frames.mkdir(parents=True, exist_ok=False)
            (self.directory / "print.gcode").write_text(self.gcode, encoding="utf-8")
            self.meta["recording_status"] = "CAPTURING" if self.meta["camera_requested"] else "DISABLED"
            self._write()
            used = 0
            failures = 0
            while not self.done.is_set():
                if not self.meta["camera_requested"]:
                    self.done.wait(1)
                    continue
                if (self.meta["frame_count"] >= MAX_FRAMES or used >= MAX_BYTES
                        or shutil.disk_usage(self.directory).free < MIN_FREE):
                    self.meta["recording_status"] = "LIMIT_REACHED"
                    self._write()
                    self.done.wait()
                    break
                try:
                    frame = self.capture()
                    if not frame or not frame.startswith(b"\xff\xd8"):
                        raise RuntimeError("No valid camera JPEG")
                    if self.done.is_set():
                        break
                    if used + len(frame) > MAX_BYTES:
                        self.meta["recording_status"] = "LIMIT_REACHED"
                        self._write()
                        self.done.wait()
                        break
                    i = self.meta["frame_count"] + 1
                    (frames / f"{i:06d}.jpg").write_bytes(frame)
                    if i == 1:
                        (self.directory / "preview.jpg").write_bytes(frame)
                    used += len(frame)
                    self.meta["frame_count"] = i
                    self.meta["recording_status"] = "CAPTURING"
                    self.meta.pop("camera_error", None)
                    failures = 0
                except Exception as exc:
                    failures += 1
                    self.meta["camera_error"] = str(exc)
                    self.meta["recording_status"] = "CAMERA_UNAVAILABLE"
                self._write()
                self.done.wait(max(self.meta["interval_seconds"], min(failures * 2, 15)))
            self.meta["final_status"] = self.final
            self.meta["print_state"] = (self.final or {}).get("state", "UNKNOWN")
            self.meta["ended_at_unix"] = time.time()
            self.meta["recording_status"] = "FINALIZING"
            self._write()
            count = self.meta["frame_count"]
            if count:
                # Keep individual frames until both export attempts complete.
                if shutil.disk_usage(self.directory).free > used + MIN_FREE:
                    with zipfile.ZipFile(self.directory / "frames.zip.tmp", "w", compression=zipfile.ZIP_STORED) as z:
                        for path in sorted(frames.glob("*.jpg")):
                            z.write(path, path.name)
                    (self.directory / "frames.zip.tmp").replace(self.directory / "frames.zip")
                ffmpeg = shutil.which("ffmpeg")
                if ffmpeg and count >= 2 and shutil.disk_usage(self.directory).free > MIN_FREE:
                    try:
                        out = self.directory / "timelapse.tmp.mp4"
                        subprocess.run([ffmpeg, "-nostdin", "-hide_banner", "-loglevel", "error", "-y",
                                        "-framerate", "24", "-i", str(frames / "%06d.jpg"),
                                        "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2",
                                        "-c:v", "libx264", "-threads", "2", "-preset", "fast",
                                        "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(out)],
                                       capture_output=True, check=True, timeout=300)
                        out.replace(self.directory / "timelapse.mp4")
                    except (OSError, subprocess.SubprocessError) as exc:
                        self.meta["video_error"] = str(exc)
                else:
                    self.meta["video_error"] = "FFmpeg unavailable, fewer than two frames, or insufficient free space."
                if (self.directory / "frames.zip").is_file():
                    shutil.rmtree(frames)
                self.meta["recording_status"] = "SAVED" if (self.directory / "timelapse.mp4").is_file() else "FRAMES_ONLY"
            else:
                self.meta["recording_status"] = "NO_FRAMES" if self.meta["camera_requested"] else "DISABLED"
            self._write()
        except Exception as exc:
            self.meta["recording_status"] = "ARCHIVE_ERROR"
            self.meta["archive_error"] = str(exc)
            try:
                self._write()
            except OSError:
                pass


def list_archives(limit=20):
    if not ROOT.exists():
        return []
    result = []
    for directory in sorted(ROOT.iterdir(), reverse=True):
        if not directory.is_dir() or not re.fullmatch(r"\d{8}-\d{6}-[0-9a-f]{8}", directory.name):
            continue
        try:
            meta = json.loads((directory / "metadata.json").read_text(encoding="utf-8"))
            meta["files"] = sorted(name for name in FILES if (directory / name).is_file())
            result.append(meta)
        except (OSError, ValueError):
            continue
        if len(result) >= limit:
            break
    return result


def archive_file(archive_id, filename):
    if not re.fullmatch(r"\d{8}-\d{6}-[0-9a-f]{8}", archive_id) or filename not in FILES:
        raise FileNotFoundError("Unknown archive file")
    path = ROOT / archive_id / filename
    if not path.is_file():
        raise FileNotFoundError("Archive file is not available")
    return path
