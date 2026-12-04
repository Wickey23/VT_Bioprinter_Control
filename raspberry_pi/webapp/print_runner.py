from __future__ import annotations

import copy
import re
import threading
import time
from typing import Any, Callable

import serial

from webapp.machine_geometry import validate_print_workspace
from webapp.cold_syringe import validate_cold_test_temperatures


ALLOWED_PRINT_COMMANDS = {
    "G0", "G00", "G1", "G01", "G28", "G90", "G91", "G92",
    "M82", "M83", "M104", "M109", "M140", "M190", "M302",
    "M400", "M114", "M105",
}


class PrintRunner:
    """Single-printer Marlin G-code streamer with explicit preflight gating.

    It intentionally sends only a small allowlist of motion/thermal/state
    commands used by the VT bioprinter slicer. Firmware-writing, EEPROM, SD
    card, and arbitrary M-code commands are not accepted by this runner.
    """

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._pause = threading.Event()
        self._cancel = threading.Event()
        self._thread: threading.Thread | None = None
        self._port: serial.Serial | None = None
        self._state: dict[str, Any] = self._idle_state()

    @staticmethod
    def _idle_state() -> dict[str, Any]:
        return {
            "state": "IDLE",
            "running": False,
            "paused": False,
            "filename": None,
            "started_at_unix": None,
            "finished_at_unix": None,
            "current_command": None,
            "current_source_line": 0,
            "current_layer": None,
            "current_trial": None,
            "awaiting_prime_confirmation": False,
            "completed_commands": 0,
            "total_commands": 0,
            "progress_percent": 0.0,
            "planned_duration_seconds": None,
            "elapsed_seconds": 0.0,
            "estimated_total_seconds": None,
            "estimated_remaining_seconds": None,
            "estimated_finish_at_unix": None,
            "last_response": [],
            "error": None,
            "stop_requested": False,
            "monitoring": {
                "enabled": False,
                "available": False,
                "status": "NOT_STARTED",
                "failure_type": None,
                "message": "Camera monitoring has not started.",
                "last_checked_layer": None,
                "last_check_unix": None,
                "metrics": None,
            },
        }

    def status(self) -> dict[str, Any]:
        with self._lock:
            state = copy.deepcopy(self._state)

        started = state.get("started_at_unix")
        finished = state.get("finished_at_unix")
        if started:
            end_time = finished or int(time.time())
            elapsed = max(0.0, float(end_time) - float(started))
            state["elapsed_seconds"] = round(elapsed, 1)

            progress = max(0.0, min(100.0, float(state.get("progress_percent") or 0.0)))
            planned = state.get("planned_duration_seconds")
            estimated_total = float(planned) if isinstance(planned, (int, float)) and planned > 0 else None

            # Once enough of the job has actually run, prefer observed throughput
            # over the slicer's geometric estimate. This naturally incorporates
            # serial latency, homing, M400 waits, and D405 layer checks.
            if state.get("running") and progress >= 2.0:
                observed_total = elapsed / max(progress / 100.0, 1e-6)
                if estimated_total is None:
                    estimated_total = observed_total
                else:
                    estimated_total = 0.35 * estimated_total + 0.65 * observed_total

            if state.get("state") == "COMPLETE":
                estimated_total = elapsed

            if estimated_total is not None:
                remaining = 0.0 if state.get("state") == "COMPLETE" else max(
                    0.0, estimated_total * (1.0 - progress / 100.0)
                )
                state["estimated_total_seconds"] = round(estimated_total, 1)
                state["estimated_remaining_seconds"] = round(remaining, 1)
                state["estimated_finish_at_unix"] = (
                    int(time.time() + remaining) if state.get("running") else None
                )
        return state

    def start(
        self,
        *,
        filename: str,
        gcode: str,
        device: str,
        baud: int,
        serial_lock: threading.Lock,
        monitor_callback: Callable[[int], dict[str, Any]] | None = None,
        planned_duration_seconds: float | None = None,
        syringe_setup: dict[str, Any] | None = None,
        archive=None,
    ) -> dict[str, Any]:
        validate_print_workspace(gcode)
        commands = self._count_commands(gcode)
        if commands <= 0:
            raise ValueError("The loaded plan contains no executable G-code commands.")

        with self._lock:
            if self._state["running"]:
                raise RuntimeError("A print is already running.")
            self._pause.clear()
            self._cancel.clear()
            self._state = self._idle_state()
            self._state.update(
                {
                    "state": "STARTING",
                    "running": True,
                    "filename": filename,
                    "started_at_unix": int(time.time()),
                    "total_commands": commands,
                    "archive_id": archive.id if archive else None,
                    "planned_duration_seconds": (
                        float(planned_duration_seconds)
                        if isinstance(planned_duration_seconds, (int, float))
                        and planned_duration_seconds > 0
                        else None
                    ),
                    "monitoring": {
                        **self._state["monitoring"],
                        "enabled": monitor_callback is not None,
                        "status": "WAITING_FOR_LAYER" if monitor_callback else "DISABLED",
                        "message": (
                            "D405 checks will run at completed layer boundaries."
                            if monitor_callback
                            else "Camera monitoring is disabled for this run. In-person supervision is required."
                        ),
                    },
                }
            )

        self._thread = threading.Thread(
            target=self._worker,
            kwargs={
                "gcode": gcode,
                "device": device,
                "baud": baud,
                "serial_lock": serial_lock,
                "monitor_callback": monitor_callback,
                "syringe_setup": syringe_setup,
                "archive": archive,
            },
            name="vt-bioprinter-print-runner",
            daemon=True,
        )
        if archive:
            try:
                archive.start()
            except Exception as exc:
                with self._lock:
                    self._state["archive_error"] = str(exc)
        self._thread.start()
        return self.status()

    def pause(self) -> dict[str, Any]:
        with self._lock:
            if not self._state["running"]:
                raise RuntimeError("No print is running.")
            self._pause.set()
            self._state["paused"] = True
            self._state["state"] = "PAUSED"
        return self.status()

    def resume(self) -> dict[str, Any]:
        with self._lock:
            if not self._state["running"]:
                raise RuntimeError("No print is running.")
            if self._cancel.is_set():
                raise RuntimeError("Print is stopping; cannot resume.")
            self._state["awaiting_prime_confirmation"] = False
            self._pause.clear()
            self._state["paused"] = False
            self._state["state"] = "PRINTING"
        return self.status()

    def request_stop(self) -> dict[str, Any]:
        with self._lock:
            if not self._state["running"]:
                raise RuntimeError("No print is running.")
            self._cancel.set()
            self._pause.clear()
            self._state["stop_requested"] = True
            self._state["state"] = "STOPPING"
            self._state["paused"] = False
        return self.status()

    def emergency_stop(self) -> bool:
        """Send Marlin M112 through the already-open print serial session."""
        with self._lock:
            port = self._port
            running = bool(self._state["running"])
        if not running or port is None:
            return False
        try:
            port.write(b"M112\n")
            port.flush()
        finally:
            self._cancel.set()
            self._pause.clear()
            with self._lock:
                self._state["state"] = "EMERGENCY_STOP"
                self._state["stop_requested"] = True
                self._state["paused"] = False
        return True

    @staticmethod
    def _command_code(raw: str) -> str | None:
        code = raw.split(";", 1)[0].strip()
        if not code:
            return None
        return code.split()[0].upper()

    def _count_commands(self, gcode: str) -> int:
        count = 0
        for raw in gcode.splitlines():
            command = self._command_code(raw)
            if command is None:
                continue
            if command not in ALLOWED_PRINT_COMMANDS:
                raise ValueError(f"Print plan contains blocked command {command}.")
            count += 1
        return count

    @staticmethod
    def _timeout_for(command: str) -> float:
        code = command.split()[0].upper()
        if code == "G28":
            return 90.0
        if code in {"M109", "M190"}:
            return 180.0
        if code == "M400":
            return 90.0
        return 20.0

    @staticmethod
    def _send_and_wait(port: serial.Serial, command: str, timeout: float) -> list[str]:
        port.write((command + "\n").encode("ascii"))
        port.flush()
        lines: list[str] = []
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            raw = port.readline()
            if not raw:
                continue
            line = raw.decode("utf-8", errors="replace").strip()
            if not line:
                continue
            lines.append(line)
            lower = line.lower()
            if lower.startswith(("error:", "!!")) or any(word in lower for word in ("prevented", "halted", "killed", "resend")) or ("unknown command" in lower and not (command == "G28" and "m420 s1" in lower)):
                raise RuntimeError(f"Marlin rejected {command}: {line}")
            if lower == "ok" or lower.startswith("ok "):
                return lines
        raise TimeoutError(f"Timed out waiting for Marlin response to {command}.")

    def _update_monitor(self, result: dict[str, Any], layer: int) -> None:
        with self._lock:
            self._state["monitoring"] = {
                "enabled": True,
                "available": bool(result.get("available")),
                "status": result.get("status", "UNKNOWN"),
                "failure_type": result.get("failure_type"),
                "message": result.get("message", ""),
                "last_checked_layer": layer,
                "last_check_unix": int(time.time()),
                "metrics": result.get("metrics"),
            }

    def _run_monitor(
        self,
        callback: Callable[[int], dict[str, Any]] | None,
        layer: int | None,
    ) -> dict[str, Any] | None:
        if callback is None or layer is None or layer < 0:
            return
        try:
            result = callback(layer)
        except Exception as exc:
            result = {
                "available": False,
                "status": "MONITOR_ERROR",
                "failure_type": None,
                "message": str(exc),
                "metrics": None,
            }
        self._update_monitor(result, layer)
        return result

    def _worker(
        self,
        *,
        gcode: str,
        device: str,
        baud: int,
        serial_lock: threading.Lock,
        monitor_callback: Callable[[int], dict[str, Any]] | None,
        syringe_setup: dict[str, Any] | None = None,
        archive=None,
    ) -> None:
        current_layer: int | None = None
        old_e = None
        settings_touched = False
        try:
            with serial_lock:
                with serial.Serial(device, baud, timeout=0.25, exclusive=True) as port:
                    with self._lock:
                        self._port = port
                    time.sleep(1.0)
                    port.reset_input_buffer()
                    port.write(b"\n")
                    port.flush()
                    time.sleep(0.35)
                    port.reset_input_buffer()

                    if syringe_setup is not None:
                        def send_setup(cmd):
                            if archive:
                                archive.event("setup_command", command=cmd)
                            response = self._send_and_wait(port, cmd, self._timeout_for(cmd))
                            if archive:
                                archive.event("setup_response", command=cmd, response=response)
                            return response
                        if not any("FIRMWARE_NAME:Marlin" in line and "Ender-3 V2" in line for line in send_setup("M115")):
                            raise RuntimeError("Expected printer identity not confirmed.")
                        if not any("not sd printing" in line.lower() for line in send_setup("M27")):
                            raise RuntimeError("SD printing idle state not confirmed.")
                        endstops = send_setup("M119")
                        for axis in ("x_min", "y_min", "z_min"):
                            if not any(re.fullmatch(rf"{axis}:\s*(open|triggered)", line, re.I) for line in endstops):
                                raise RuntimeError(f"Required {axis} endstop status not confirmed.")
                        send_setup("M400")
                        validate_cold_test_temperatures(" ".join(send_setup("M105")), bool(syringe_setup["heater_isolated"]))
                        def read_e(lines, code):
                            for line in lines:
                                m = re.search(rf"\b{code}\s+.*?\bE(-?\d+(?:\.\d+)?)", line)
                                if m and 0 < float(m[1]) <= 100000:
                                    return float(m[1])
                            raise RuntimeError(f"Could not read {code} E setting.")
                        original = send_setup("M503")
                        old_e = {code: read_e(original, code) for code in ("M92", "M203", "M201")}
                        if self._cancel.is_set():
                            raise RuntimeError("Cancelled before print setup.")
                        settings_touched = True
                        send_setup(f"M92 E{int(syringe_setup['steps'])}")
                        send_setup("M203 E0.2")
                        send_setup("M201 E1")
                        measured = send_setup("M503")
                        if abs(read_e(measured, "M92") - int(syringe_setup["steps"])) > 0.1 or read_e(measured, "M203") > 0.21 or read_e(measured, "M201") > 1.01:
                            raise RuntimeError("Calibrated E settings could not be verified.")
                    with self._lock:
                        self._state["state"] = "PRINTING"

                    for source_line, raw in enumerate(gcode.splitlines(), start=1):
                        stripped = raw.strip()
                        if self._cancel.is_set():
                            break

                        if stripped in {";PURGE_START", ";PURGE_END"}:
                            if syringe_setup is not None:
                                if stripped == ";PURGE_START":
                                    with self._lock:
                                        self._state["current_trial"] = "purge"
                                    if archive:
                                        archive.event("purge_started")
                                    if syringe_setup.get("fast_purge_verified"):
                                        send_setup("M203 E0.34")
                                        cap = read_e(send_setup("M503"), "M203")
                                        if not 0.333 <= cap <= 0.35:
                                            raise RuntimeError("Fast purge E speed limit could not be verified.")
                                else:
                                    if syringe_setup.get("fast_purge_verified"):
                                        send_setup("M203 E0.2")
                                        cap = read_e(send_setup("M503"), "M203")
                                        if not 0.19 <= cap <= 0.21:
                                            raise RuntimeError("Normal deposition E limit could not be restored.")
                                    if archive:
                                        archive.event("purge_completed")
                            continue

                        if stripped == ";PRIME_START" or stripped.startswith(";TRIAL:"):
                            trial = "prime" if stripped == ";PRIME_START" else stripped.split(":", 1)[1].split()[0]
                            with self._lock:
                                self._state["current_trial"] = trial
                            if archive:
                                archive.event("trial_started", trial=trial)
                            continue
                        if stripped == ";PRIME_CHECK":
                            # Generated plan already waits for motion and lifts the tip.
                            # Dry runs do not extrude, so no prime confirmation is needed.
                            if syringe_setup is not None:
                                with self._lock:
                                    if self._cancel.is_set():
                                        break
                                    self._pause.set()
                                    self._state["paused"] = True
                                    self._state["state"] = "PAUSED"
                                    self._state["awaiting_prime_confirmation"] = True
                                if archive:
                                    archive.event("prime_confirmation_requested")
                                while self._pause.is_set() and not self._cancel.is_set():
                                    time.sleep(0.1)
                                if self._cancel.is_set():
                                    break
                                if archive:
                                    archive.event("prime_confirmed_by_operator")
                            continue

                        if stripped.upper().startswith(";LAYER:"):
                            try:
                                next_layer = int(stripped.split(":", 1)[1].strip())
                            except ValueError:
                                next_layer = current_layer
                            if current_layer is not None and next_layer != current_layer:
                                self._send_and_wait(port, "M400", 90.0)
                                observation = self._run_monitor(monitor_callback, current_layer)
                                if archive:
                                    archive.event("layer_completed", layer=current_layer, observation=observation)
                            current_layer = next_layer
                            with self._lock:
                                self._state["current_layer"] = current_layer
                            continue

                        command = stripped.split(";", 1)[0].strip()
                        if not command:
                            continue

                        code = command.split()[0].upper()
                        if code not in ALLOWED_PRINT_COMMANDS:
                            raise RuntimeError(f"Blocked G-code command encountered during print: {code}")

                        while self._pause.is_set() and not self._cancel.is_set():
                            time.sleep(0.1)

                        if self._cancel.is_set():
                            break

                        with self._lock:
                            self._state["current_command"] = command
                            self._state["current_source_line"] = source_line

                        if archive:
                            archive.event("command_sent", line=source_line, layer=current_layer, command=command)
                        response = self._send_and_wait(port, command, self._timeout_for(command))
                        if archive:
                            archive.event("command_ack", line=source_line, layer=current_layer, command=command, response=response)

                        with self._lock:
                            self._state["last_response"] = response[-8:]
                            self._state["completed_commands"] += 1
                            total = max(1, int(self._state["total_commands"]))
                            self._state["progress_percent"] = round(
                                self._state["completed_commands"] / total * 100.0, 2
                            )

                    if settings_touched and self._state.get("state") != "EMERGENCY_STOP":
                        self._send_and_wait(port, "M400", 90.0)
                        for command in ["M302 S170 P0", *(f"{code} E{value:g}" for code, value in old_e.items()), "M82"]:
                            self._send_and_wait(port, command, 20.0)
                        restored = self._send_and_wait(port, "M503", 20.0)
                        for code, value in old_e.items():
                            if abs(read_e(restored, code) - value) > 0.01:
                                raise RuntimeError(f"Failed to verify restoration of {code}.")
                        settings_touched = False
                    if self._cancel.is_set():
                        # Do not silently issue M112 here. Stop means stop sending
                        # new commands; use the dedicated emergency-stop control
                        # for an immediate firmware kill.
                        with self._lock:
                            self._state["state"] = "STOPPED"
                    else:
                        self._send_and_wait(port, "M400", 90.0)
                        observation = self._run_monitor(monitor_callback, current_layer)
                        if archive:
                            archive.event("layer_completed", layer=current_layer, observation=observation)
                        with self._lock:
                            self._state["state"] = "COMPLETE"
                            self._state["progress_percent"] = 100.0

        except Exception as exc:
            with self._lock:
                if self._state.get("state") != "EMERGENCY_STOP":
                    self._state["state"] = "ERROR"
                    self._state["error"] = str(exc) + (" Temporary E configuration may remain; cut power, disconnect USB, restart and verify M503 before further motion." if settings_touched else "")
        finally:
            with self._lock:
                self._port = None
                self._state["running"] = False
                self._state["paused"] = False
                self._state["current_command"] = None
                self._state["awaiting_prime_confirmation"] = False
                self._state["finished_at_unix"] = int(time.time())
                final = copy.deepcopy(self._state)
            if archive:
                archive.event("print_finished", state=final["state"], error=final.get("error"))
                archive.finish(final)
