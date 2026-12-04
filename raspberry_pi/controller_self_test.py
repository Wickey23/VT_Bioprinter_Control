#!/usr/bin/env python3
"""Offline sanity checks for VT Bioprinter calibration and G-code logic."""

from __future__ import annotations

import math
import tempfile
from pathlib import Path

import numpy as np

from webapp import bioprint
from webapp import calibration
from webapp import print_plan
from webapp import quality
from webapp import vision
from webapp import failure_detection
from webapp import print_runner


def assert_close(actual: float, expected: float, tol: float, label: str) -> None:
    if abs(actual - expected) > tol:
        raise AssertionError(f"{label}: expected {expected}, got {actual}")


def test_rigid_transform() -> None:
    source = np.asarray(
        [
            [0.0, 0.0, 500.0],
            [220.0, 0.0, 500.0],
            [220.0, 220.0, 500.0],
            [0.0, 220.0, 500.0],
        ]
    )
    target = np.asarray(
        [
            [0.0, 0.0, 0.0],
            [220.0, 0.0, 0.0],
            [220.0, 220.0, 0.0],
            [0.0, 220.0, 0.0],
        ]
    )
    rotation, translation = calibration._rigid_transform(source, target)
    predicted = (rotation @ source.T).T + translation
    error = np.sqrt(np.mean(np.sum((predicted - target) ** 2, axis=1)))
    assert_close(float(error), 0.0, 1e-8, "rigid transform RMS")


def test_gcode_parser() -> None:
    sample = """G90
M82
G92 E0
G0 X0 Y0 Z0.2 F1200
G1 X10 Y0 E1 F300
G1 X10 Y10 E2
G1 X0 Y10 E3
G1 X0 Y0 E4
"""
    with tempfile.TemporaryDirectory() as tmp:
        original = print_plan.ACTIVE_PLAN
        try:
            print_plan.ACTIVE_PLAN = Path(tmp) / "active.json"
            plan = print_plan.parse_gcode(sample, "self-test.gcode")
        finally:
            print_plan.ACTIVE_PLAN = original

    if plan["extruding_segment_count"] != 4:
        raise AssertionError("Expected 4 extruding segments")
    assert_close(float(plan["extruding_motion_mm"]), 40.0, 1e-5, "extruding path")


def test_syringe_stl_slicer() -> None:
    # 10 x 10 x 1 mm ASCII STL box, sufficient to test layer intersection,
    # contour generation, infill, and syringe E conversion offline.
    stl = b"""solid box
facet normal 0 0 -1
 outer loop
  vertex 0 0 0
  vertex 10 10 0
  vertex 10 0 0
 endloop
endfacet
facet normal 0 0 -1
 outer loop
  vertex 0 0 0
  vertex 0 10 0
  vertex 10 10 0
 endloop
endfacet
facet normal 0 0 1
 outer loop
  vertex 0 0 1
  vertex 10 0 1
  vertex 10 10 1
 endloop
endfacet
facet normal 0 0 1
 outer loop
  vertex 0 0 1
  vertex 10 10 1
  vertex 0 10 1
 endloop
endfacet
facet normal 0 -1 0
 outer loop
  vertex 0 0 0
  vertex 10 0 0
  vertex 10 0 1
 endloop
endfacet
facet normal 0 -1 0
 outer loop
  vertex 0 0 0
  vertex 10 0 1
  vertex 0 0 1
 endloop
endfacet
facet normal 1 0 0
 outer loop
  vertex 10 0 0
  vertex 10 10 0
  vertex 10 10 1
 endloop
endfacet
facet normal 1 0 0
 outer loop
  vertex 10 0 0
  vertex 10 10 1
  vertex 10 0 1
 endloop
endfacet
facet normal 0 1 0
 outer loop
  vertex 10 10 0
  vertex 0 10 0
  vertex 0 10 1
 endloop
endfacet
facet normal 0 1 0
 outer loop
  vertex 10 10 0
  vertex 0 10 1
  vertex 10 10 1
 endloop
endfacet
facet normal -1 0 0
 outer loop
  vertex 0 10 0
  vertex 0 0 0
  vertex 0 0 1
 endloop
endfacet
facet normal -1 0 0
 outer loop
  vertex 0 10 0
  vertex 0 0 1
  vertex 0 10 1
 endloop
endfacet
endsolid box
"""
    with tempfile.TemporaryDirectory() as tmp:
        original = print_plan.ACTIVE_PLAN
        try:
            print_plan.ACTIVE_PLAN = Path(tmp) / "active.json"
            result = print_plan.slice_stl_to_syringe_gcode(
                stl,
                filename="box.stl",
                layer_height_mm=0.5,
                bead_width_mm=0.8,
                infill_percent=20.0,
                syringe_diameter_mm=14.5,
            )
        finally:
            print_plan.ACTIVE_PLAN = original

    summary = result["summary"]
    if int(summary["generated_layers"]) < 1:
        raise AssertionError("Expected at least one generated slicer layer")
    if float(summary["estimated_plunger_travel_mm"]) <= 0:
        raise AssertionError("Expected positive syringe plunger travel")
    if " E" not in result["gcode"]:
        raise AssertionError("Expected syringe E moves in generated G-code")
    if "preflight" not in summary:
        raise AssertionError("Expected slicer preflight metadata")
    if summary["preflight"]["ready_for_physical_print"]:
        raise AssertionError("Default uncalibrated slicer plan should be blocked from physical printing")


def test_bioprint_preflight() -> None:
    ratio = bioprint.e_per_path_mm(
        bead_width_mm=0.8,
        layer_height_mm=0.3,
        syringe_inner_diameter_mm=14.5,
        extrusion_multiplier=1.0,
    )
    if ratio <= 0:
        raise AssertionError("Expected positive syringe E/path ratio")

    blocked = bioprint.build_preflight(
        model_size_mm=[20.0, 20.0, 3.0],
        bounds_mm={"min": [100.0, 100.0, 0.3], "max": [120.0, 120.0, 3.0]},
        estimated_volume_ml=0.5,
        syringe_capacity_ml=10.0,
        unsupported_ratio=0.15,
        support_strategy="self_supporting",
        e_steps_calibrated=False,
        motor_direction_verified=False,
    )
    if blocked["ready_for_physical_print"]:
        raise AssertionError("Expected uncalibrated unsupported print to be blocked")

    ready = bioprint.build_preflight(
        model_size_mm=[20.0, 20.0, 3.0],
        bounds_mm={"min": [100.0, 100.0, 0.3], "max": [120.0, 120.0, 3.0]},
        estimated_volume_ml=0.5,
        syringe_capacity_ml=10.0,
        unsupported_ratio=0.15,
        support_strategy="support_bath",
        e_steps_calibrated=True,
        motor_direction_verified=True,
    )
    if not ready["ready_for_physical_print"]:
        raise AssertionError("Expected calibrated support-bath plan to pass preflight")


def test_explicit_layer_parser() -> None:
    sample = """G90
M83
;LAYER:0
G0 Z0.3
G0 Z1.3
G0 X10 Y10
G0 Z0.3
G1 X20 Y10 E0.01 F240
;LAYER:1
G0 Z0.6
G0 Z1.6
G0 X10 Y20
G0 Z0.6
G1 X20 Y20 E0.01 F240
"""
    with tempfile.TemporaryDirectory() as tmp:
        original = print_plan.ACTIVE_PLAN
        try:
            print_plan.ACTIVE_PLAN = Path(tmp) / "active.json"
            plan = print_plan.parse_gcode(sample, "layer-test.gcode")
        finally:
            print_plan.ACTIVE_PLAN = original
    if plan["layer_count_estimate"] != 2:
        raise AssertionError(f"Expected 2 explicit layers, got {plan['layer_count_estimate']}")


def test_failure_classifier() -> None:
    result = {
        "advisory_status": "FAULT",
        "missing_path_samples": 3,
        "excess_off_path_samples": 0,
        "coverage_percent": 70.0,
        "within_tolerance_percent": 65.0,
        "mean_height_error_mm": -0.2,
        "rms_height_error_mm": 0.3,
    }
    assessment = failure_detection.classify_quality(result)
    if assessment["failure_type"] != "MISSING_OR_UNDER_EXTRUSION":
        raise AssertionError("Expected missing/under-extrusion classification")


def test_print_runner_allowlist() -> None:
    runner = print_runner.PrintRunner()
    if runner._count_commands("G90\nM83\nG1 X1 Y1 E0.01 F240\nM400\n") != 4:
        raise AssertionError("Expected allowed print commands to be counted")
    try:
        runner._count_commands("M500\n")
    except ValueError:
        pass
    else:
        raise AssertionError("Firmware/EEPROM command M500 must be blocked by print runner")


def test_projection_math() -> None:
    profile = {
        "camera": {
            "frame_width": 640,
            "frame_height": 480,
            "intrinsics": {
                "width": 640,
                "height": 480,
                "fx": 600.0,
                "fy": 600.0,
                "ppx": 320.0,
                "ppy": 240.0,
            },
        },
        "camera_to_printer": {
            "rotation": np.eye(3).tolist(),
            "translation_mm": [0.0, 0.0, -500.0],
        },
    }
    camera = print_plan.printer_to_camera(profile, [0.0, 0.0, 0.0])
    assert_close(camera[2], 0.5, 1e-9, "printer-to-camera Z")
    pixel = print_plan.project_camera_point(profile, camera)
    if pixel is None:
        raise AssertionError("Expected projected center pixel")
    assert_close(pixel[0], 320.0, 1e-9, "projected u")
    assert_close(pixel[1], 240.0, 1e-9, "projected v")


def test_quality_engine() -> None:
    plan = {
        "segments": [
            {
                "start": [0.0, 0.0, 1.0],
                "end": [10.0, 0.0, 1.0],
                "extruding": True,
            }
        ]
    }
    surface = {
        "baseline_compatible": True,
        "deposition": {"mean_delta_z_mm": 1.0},
        "samples": [
            {
                "u": 10.0,
                "v": 10.0,
                "x_mm": 5.0,
                "y_mm": 0.1,
                "z_mm": 1.0,
                "delta_z_mm": 1.0,
            }
        ],
    }
    result = quality.analyze_final_surface_quality(
        surface,
        plan,
        path_radius_mm=1.0,
        min_deposition_height_mm=0.1,
        height_tolerance_mm=0.2,
    )
    if result["advisory_status"] != "NORMAL":
        raise AssertionError("Expected NORMAL synthetic quality advisory")
    assert_close(float(result["coverage_percent"]), 100.0, 1e-9, "quality coverage")


def test_vision_tracker() -> None:
    frame = np.zeros((100, 120, 3), dtype=np.uint8)
    # Build a small asymmetric high-contrast pattern around (70, 45).
    frame[40:51, 65:76, :] = 40
    frame[42:49, 67:73, 0] = 230
    frame[43:48, 69:75, 1] = 180
    frame[45:50, 66:70, 2] = 120

    gray = (
        0.299 * frame[40:51, 65:76, 0]
        + 0.587 * frame[40:51, 65:76, 1]
        + 0.114 * frame[40:51, 65:76, 2]
    ).astype(np.uint8)

    template = {
        "size": 11,
        "u": 70.0,
        "v": 45.0,
        "pixels": gray.reshape(-1).astype(int).tolist(),
    }
    result = vision.track_template(
        frame,
        template,
        predicted_pixel=[68.0, 44.0],
        local_radius=20,
        coarse_stride=4,
    )
    assert_close(float(result["u"]), 70.0, 1.0, "vision tracker u")
    assert_close(float(result["v"]), 45.0, 1.0, "vision tracker v")


def test_relocated_x_workspace() -> None:
    from webapp.machine_geometry import validate_print_workspace, AXIS_LIMITS_MM
    assert AXIS_LIMITS_MM["X"] == (0.0, 130.0)
    validate_print_workspace("G90\nG28\nG0 Z10\nG0 X130 Y110\n")
    for code in ("G90\nG28\nG0 X130.001\n", "G90\nG28\nG0 X-0.01\n",
                 "G90\nG28\nG91\nG0 X10\n", "G90\nG28\nG92 X0\n",
                 "G90\nG28\nG0 X65Y110\n"):
        try:
            validate_print_workspace(code)
        except ValueError:
            pass
        else:
            raise AssertionError(f"Unsafe workspace path accepted: {code!r}")


def test_cold_syringe_temperature_gate() -> None:
    from webapp.cold_syringe import validate_cold_test_temperatures
    missing = "ok T:-15.00 /0.00 B:19.41 /0.00 @:0 B@:0"
    normal = "ok T:19.00 /0.00 B:19.41 /0.00 @:0 B@:0"
    validate_cold_test_temperatures(normal)
    validate_cold_test_temperatures(missing, heater_isolated=True)
    for report, isolated in (
        (missing, False),
        (missing.replace("B:19.41", "B:-15.00"), True),
        (missing.replace("T:-15.00 /0.00", "T:-15.00 /200.00"), True),
        (missing.replace("@:0 B@", "@:30 B@"), True),
        (missing.replace("B@:0", "B@:10"), True),
        (missing.replace("B@:0", ""), True),
        (missing.replace("T:-15.00", "T:100.00"), True),
    ):
        try:
            validate_cold_test_temperatures(report, heater_isolated=isolated)
        except RuntimeError:
            pass
        else:
            raise AssertionError(f"Unsafe temperature gate accepted {report!r}")


def test_first_lattice_direction() -> None:
    from webapp.first_lattice import map_e_direction
    g = "G90\nG28\nM83\nG1 X65 Y110 E0.25 F60\n"
    assert "E-0.2500000" in map_e_direction(g, True)
    assert "E0.25" in map_e_direction(g, False)
    try:
        map_e_direction("G90\nG1 X65 E1\n", True)
    except ValueError:
        pass
    else:
        raise AssertionError("Absolute E should be rejected")


def test_live_syringe_speed() -> None:
    from webapp.syringe_speed import run_speed, next_run_segment_mm
    assert run_speed(5, "unloaded") == 5
    assert run_speed(20, "unloaded") == 20
    assert run_speed(20, "water") == 1
    assert next_run_segment_mm(2, 20) == 0.2
    assert run_speed(5, "water") == 1
    assert next_run_segment_mm(2, 1) == 0.05
    assert next_run_segment_mm(2, 5) == 0.2
    assert next_run_segment_mm(0.03, 5) == 0.03
    for feed in (1, 2, 3, 5, 10, 15, 20):
        remaining = 2.0
        while remaining > 0.00001:
            step = next_run_segment_mm(remaining, feed)
            assert 0 < step <= 0.2 and step <= remaining + 0.00001
            assert step / feed * 60 <= 3.001
            remaining = round(remaining - step, 4)


def test_print_archive() -> None:
    import tempfile
    import zipfile
    from pathlib import Path
    from unittest.mock import patch
    from webapp import print_archive

    with tempfile.TemporaryDirectory() as temp:
        root = Path(temp) / "archive"
        samples = iter([b"\xff\xd8sample-one", b"\xff\xd8sample-two"])
        def capture():
            try:
                return next(samples)
            except StopIteration:
                archive.finish({"state": "STOPPED"})
                raise RuntimeError("Test capture finished")

        with patch.object(print_archive, "ROOT", root), \
             patch.object(print_archive, "MIN_FREE", 0), \
             patch.object(print_archive.shutil, "which", return_value=None):
            archive = print_archive.PrintArchive(filename="test.gcode", gcode="G90\n",
                settings={"reverse_e": True}, record_camera=True, interval=0, capture=capture)
            archive._run()
            records = print_archive.list_archives()
            assert len(records) == 1 and records[0]["print_state"] == "STOPPED"
            assert records[0]["frame_count"] == 2 and records[0]["recording_status"] == "FRAMES_ONLY"
            assert print_archive.archive_file(archive.id, "print.gcode").read_text() == "G90\n"
            with zipfile.ZipFile(print_archive.archive_file(archive.id, "frames.zip")) as frames:
                assert frames.namelist() == ["000001.jpg", "000002.jpg"]
            try:
                print_archive.archive_file(archive.id, "../metadata.json")
            except FileNotFoundError:
                pass
            else:
                raise AssertionError("Archive must reject path traversal")
            unrecorded = print_archive.PrintArchive(filename="no-camera.gcode", gcode="G90\n",
                settings={}, record_camera=False, interval=1, capture=lambda: None)
            unrecorded.finish({"state": "COMPLETE"})
            unrecorded._run()
            assert unrecorded.meta["recording_status"] == "DISABLED"
            assert unrecorded.meta["print_state"] == "COMPLETE"


def test_line_test_generator() -> None:
    from unittest.mock import patch
    from webapp.first_lattice import build_line_test, map_e_direction
    from webapp.machine_geometry import validate_print_workspace
    with tempfile.TemporaryDirectory() as temp:
        with patch.object(print_plan, "PLAN_DIR", Path(temp)), patch.object(print_plan, "ACTIVE_PLAN", Path(temp)/"active.json"):
            result = build_line_test(e_steps_calibrated=True, motor_direction_verified=True)
            trials = result["summary"]["line_trials"]
            assert result["summary"]["nozzle_gap_mm"] == 1.0
            assert all(t["z_mm"] == 1.0 for t in trials)
            assert result["summary"]["priming_line"]["z_mm"] == 1.0
            assert len(trials) == 6
            # The parser may omit stationary E-only moves from geometric segments.
            assert sum(1 for line in result["gcode"].splitlines() if line.startswith("G1 X") and " E" in line) == 7
            prime = result["summary"]["priming_line"]
            assert prime["excluded_from_measured_trials"]
            assert prime["length_mm"] == 30
            assert prime["plunger_feed_mm_min"] <= 2.2
            assert result["gcode"].index(";PRIME_START") < result["gcode"].index(";PRIME_CHECK") < result["gcode"].index(";TRIAL:1 ")
            assert "M400\n;PRIME_CHECK" in result["gcode"]
            purge = result["summary"]["stationary_purge"]
            assert purge["plunger_travel_mm"] == 1.0 and purge["plunger_feed_mm_min"] == 2
            assert result["gcode"].count("G1 E0.2000000 F2\n") == 5
            assert result["gcode"].index(";PURGE_START") < result["gcode"].index(";PURGE_END") < result["gcode"].index(";PRIME_START")
            assert_close(result["summary"]["estimated_volume_ml"], purge["volume_ml"] + prime["volume_ml"] + sum(t["volume_ml"] for t in trials), 1e-9, "total line test volume including purge and prime")
            fast = build_line_test(purge_feed_mm_min=20)
            assert fast["gcode"].count("G1 E0.2000000 F20\n") == 5
            assert map_e_direction(fast["gcode"], True).count("G1 E-0.2000000 F20\n") == 5
            assert result["preflight"]["ready_for_physical_print"]
            assert [t["print_feed_mm_min"] for t in trials] == [60,60,60,120,120,120]
            assert [t["extrusion_multiplier"] for t in trials] == [1,1.5,2,1,1.5,2]
            assert max(t["plunger_feed_mm_min"] for t in trials) <= 2.2
            validate_print_workspace(map_e_direction(result["gcode"], True))
            assert not build_line_test()["preflight"]["ready_for_physical_print"]


def main() -> int:
    tests = [
        ("six-line calibration generator", test_line_test_generator),
        ("print archive", test_print_archive),
        ("live syringe speed", test_live_syringe_speed),
        ("first lattice direction", test_first_lattice_direction),
        ("cold syringe temperature gate", test_cold_syringe_temperature_gate),
        ("relocated X workspace", test_relocated_x_workspace),
        ("rigid transform", test_rigid_transform),
        ("G-code parser", test_gcode_parser),
        ("syringe STL slicer", test_syringe_stl_slicer),
        ("bioprint preflight", test_bioprint_preflight),
        ("explicit layer parser", test_explicit_layer_parser),
        ("failure classifier", test_failure_classifier),
        ("print runner allowlist", test_print_runner_allowlist),
        ("projection math", test_projection_math),
        ("quality engine", test_quality_engine),
        ("vision tracker", test_vision_tracker),
    ]
    for name, test in tests:
        test()
        print(f"PASS: {name}")
    print("All offline controller self-tests passed.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
