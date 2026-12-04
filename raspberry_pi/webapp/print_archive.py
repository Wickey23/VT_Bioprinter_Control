"""Independent, bounded print archive. Never issues printer commands."""
from __future__ import annotations

import json
import queue
import io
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
FILES = {"metadata.json", "print.gcode", "timelapse.mp4", "frames.zip", "preview.jpg", "telemetry.jsonl", "frame_index.jsonl", "calibration.json", "labels.json"}


def _save_json(path, data):
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, indent=2), encoding="utf-8")
    tmp.replace(path)


class PrintArchive:
    def __init__(self, *, filename, gcode, settings, record_camera, interval, capture, capture_sample=None, calibration=None):
        self.id = time.strftime("%Y%m%d-%H%M%S", time.gmtime()) + "-" + uuid.uuid4().hex[:8]
        self.directory = ROOT / self.id
        self.gcode = gcode
        self.capture = capture
        self.capture_sample = capture_sample
        self.calibration = calibration
        self.events = queue.Queue(maxsize=4096)
        self.dropped_events = 0
        self.telemetry_error = None
        self.done = threading.Event()
        self.final = None
        self.meta = {"id": self.id, "filename": filename, "started_at_unix": time.time(),
                     "settings": settings, "camera_requested": record_camera,
                     "interval_seconds": interval, "playback_fps": 24,
                     "frame_count": 0, "recording_status": "STARTING", "print_state": "STARTING",
                     "schema_version": 2, "timestamp_basis": "host Unix UTC seconds; not hardware clock",
                     "depth_format": "compressed numpy uint16 sensor units plus depth_scale_m",
                     "position_semantics": "commanded motion / firmware replies, not independently measured actual pose"}

    def start(self):
        threading.Thread(target=self._run, name="print-archive-" + self.id, daemon=True).start()

    def finish(self, final):
        self.final = final
        self.done.set()

    def event(self, kind, **data):
        """Nonblocking queue; no disk or camera operations on motion thread."""
        try:
            self.events.put_nowait({"t_unix": time.time(), "event": kind, **data})
        except queue.Full:
            self.dropped_events += 1

    def _telemetry(self):
        try:
            with (self.directory / "telemetry.jsonl").open("w", encoding="utf-8") as stream:
                count = 0
                while not self.done.is_set() or not self.events.empty():
                    try:
                        item = self.events.get(timeout=0.2)
                    except queue.Empty:
                        continue
                    if count >= 100000 or (count % 128 == 0 and shutil.disk_usage(self.directory).free < MIN_FREE):
                        self.telemetry_error = "Telemetry storage limit reached"
                        break
                    stream.write(json.dumps(item, default=str) + "\n")
                    count += 1
                    if count % 16 == 0:
                        stream.flush()
        except Exception as exc:
            self.telemetry_error = str(exc)

    def _write(self):
        _save_json(self.directory / "metadata.json", self.meta)

    def _run(self):
        frames = self.directory / "frames"
        try:
            frames.mkdir(parents=True, exist_ok=False)
            (self.directory / "print.gcode").write_text(self.gcode, encoding="utf-8")
            self.meta["recording_status"] = "CAPTURING" if self.meta["camera_requested"] else "DISABLED"
            if self.calibration is not None:
                _save_json(self.directory / "calibration.json", self.calibration)
            self._write()
            telemetry = threading.Thread(target=self._telemetry, daemon=True, name="print-telemetry-" + self.id)
            telemetry.start()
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
                    sample = self.capture_sample() if self.capture_sample else None
                    frame = sample["jpeg"] if sample else self.capture()
                    capture_time = sample["t_unix"] if sample else time.time()
                    depth_blob = None
                    if sample and sample.get("depth") is not None:
                        import numpy as np
                        buf = io.BytesIO()
                        np.savez_compressed(buf, depth=sample["depth"], depth_scale_m=sample["depth_scale_m"])
                        depth_blob = buf.getvalue()
                    if not frame or not frame.startswith(b"\xff\xd8"):
                        raise RuntimeError("No valid camera JPEG")
                    if self.done.is_set():
                        break
                    if used + len(frame) + (len(depth_blob) if depth_blob else 0) > MAX_BYTES:
                        self.meta["recording_status"] = "LIMIT_REACHED"
                        self._write()
                        self.done.wait()
                        break
                    i = self.meta["frame_count"] + 1
                    (frames / f"{i:06d}.jpg").write_bytes(frame)
                    if depth_blob:
                        (frames / f"{i:06d}.npz").write_bytes(depth_blob)
                    with (self.directory / "frame_index.jsonl").open("a", encoding="utf-8") as index:
                        index.write(json.dumps({"frame": i, "t_unix": capture_time,
                            "image": f"{i:06d}.jpg", "depth": f"{i:06d}.npz" if depth_blob else None,
                            "intrinsics": sample.get("intrinsics") if sample else None,
                            "view_mode": sample.get("view_mode") if sample else None,
                            "depth_measurement": sample.get("measurement") if sample else None}, default=str) + "\n")
                    if i == 1:
                        (self.directory / "preview.jpg").write_bytes(frame)
                    used += len(frame) + (len(depth_blob) if depth_blob else 0)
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
            telemetry.join(timeout=5)
            self.meta["telemetry_dropped_events"] = self.dropped_events
            self.meta["telemetry_error"] = self.telemetry_error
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
                        for path in sorted(frames.iterdir()):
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


_LABEL_LOCK = threading.Lock()
def save_labels(archive_id, outcome, defects, notes):
    # Resolve using the same strict archive identifier validation.
    path = archive_file(archive_id, "metadata.json")
    data = json.loads(path.read_text(encoding="utf-8"))
    if data.get("print_state") in {"STARTING", "UNKNOWN"}:
        raise ValueError("Label only a finished print.")
    labels = {"source": "human_operator", "labeled_at_unix": time.time(),
              "outcome": outcome, "defects": defects, "notes": notes}
    with _LABEL_LOCK:
        _save_json(path.parent / "labels.json", labels)
    return labels
