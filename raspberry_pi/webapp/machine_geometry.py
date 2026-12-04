"""Provisional machine coordinates for the relocated Enderstruder X endstop.

These are host-side limits, not firmware endstops or measured bed geometry.
"""
import re
import math

AXIS_LIMITS_MM = {"X": (0.0, 130.0), "Y": (0.0, 220.0), "Z": (0.0, 250.0)}
WORKSPACE_CENTER_X_MM = 65.0
WORKSPACE_CENTER_Y_MM = 110.0

def validate_print_workspace(gcode: str) -> None:
    """Reject unsafe or ambiguous XYZ commands before physical streaming.

    Only absolute, explicitly tokenized generated motion is supported. G28
    remains a physical homing operation and requires verified clearance.
    """
    homed = False
    absolute = False
    moved = False
    for line_no, raw in enumerate(gcode.splitlines(), 1):
        code = raw.split(";", 1)[0].strip().upper()
        if not code:
            continue
        tokens = code.split()
        cmd = tokens[0]
        if cmd == "G90":
            if len(tokens) != 1:
                raise ValueError(f"Ambiguous G90 at line {line_no}.")
            absolute = True
        elif cmd == "G91":
            raise ValueError(f"Relative XYZ motion is not supported at line {line_no}.")
        elif cmd == "G28":
            if homed or moved or len(tokens) != 1:
                raise ValueError(f"Unexpected or partial homing at line {line_no}.")
            homed = True
        elif cmd == "G92":
            if len(tokens) != 2 or not re.fullmatch(r"E[+-]?(?:\d+(?:\.\d*)?|\.\d+)", tokens[1]):
                raise ValueError(f"Only G92 E is supported at line {line_no}.")
        elif cmd in {"G0", "G00", "G1", "G01"}:
            if not homed or not absolute:
                raise ValueError(f"Motion before absolute mode and homing at line {line_no}.")
            moved = True
            seen = set()
            for token in tokens[1:]:
                match = re.fullmatch(r"([XYZEF])([+-]?(?:\d+(?:\.\d*)?|\.\d+))", token)
                if not match or match[1] in seen:
                    raise ValueError(f"Ambiguous motion token {token!r} at line {line_no}.")
                axis, number = match.groups()
                seen.add(axis)
                value = float(number)
                if not math.isfinite(value):
                    raise ValueError(f"Nonfinite motion at line {line_no}.")
                if axis in AXIS_LIMITS_MM:
                    lo, hi = AXIS_LIMITS_MM[axis]
                    if not lo <= value <= hi:
                        raise ValueError(f"Line {line_no}: {axis}{value:g} outside host limit {lo:g}–{hi:g} mm. Re-slice for the current workspace.")
        elif cmd.startswith("G"):
            raise ValueError(f"Unsupported geometric command at line {line_no}: {cmd}.")
