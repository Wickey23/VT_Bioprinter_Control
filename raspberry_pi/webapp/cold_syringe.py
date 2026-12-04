"""Host-only checks for manual cold syringe commissioning.

An absent hotend sensor is accepted only when the operator has physically
verified the heater is electrically disconnected and its leads are secured.
This does not disable or override Marlin's own thermal fault handling.
"""
import re


def validate_cold_test_temperatures(report: str, heater_isolated: bool = False) -> None:
    for label in ("T", "B"):
        match = re.search(rf"(?:^|\s){label}:\s*(-?\d+(?:\.\d+)?)\s*/\s*(-?\d+(?:\.\d+)?)", report)
        if not match:
            raise RuntimeError(f"Missing {label} temperature/target in M105: {report}")
        temperature, target = map(float, match.groups())
        if target != 0:
            raise RuntimeError(f"{label} target is not zero: {report}")
        if 0 <= temperature <= 50:
            continue
        if label == "T" and heater_isolated and temperature == -15.0:
            # Specific missing-sensor value observed on this converted machine.
            # The physical absence of a heater must be verified by the operator.
            continue
        raise RuntimeError(
            f"{label} reading invalid for cold testing ({report}). "
            "For the removed hotend only, physically verify electrical heater isolation "
            "and use the unheated syringe confirmation. Never proceed with an invalid bed sensor."
        )
    for label in ("@", "B@"):
        output = re.search(rf"(?:^|\s){re.escape(label)}:\s*(\d+(?:\.\d+)?)(?=\s|$)", report)
        if not output or float(output.group(1)) != 0:
            raise RuntimeError(f"{label} heater output not confirmed zero: {report}")
