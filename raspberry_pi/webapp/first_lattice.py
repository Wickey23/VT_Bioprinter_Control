"""First 14G single-strand scaffold and relative E direction conversion."""
import math
import re
from webapp.bioprint import build_preflight, e_per_path_mm, syringe_area_mm2
from webapp.machine_geometry import WORKSPACE_CENTER_X_MM, WORKSPACE_CENTER_Y_MM, validate_print_workspace
from webapp.print_plan import parse_gcode, save_plan

def map_e_direction(gcode, reverse):
    relative = False
    result = []
    for raw in gcode.splitlines():
        code, sep, comment = raw.partition(";")
        tokens = code.split()
        if tokens:
            cmd = tokens[0].upper()
            if cmd in {"G90", "G91", "M82"}:
                relative = False
            elif cmd == "M83":
                relative = True
            elif cmd in {"G0", "G00", "G1", "G01"}:
                for i, tok in enumerate(tokens[1:], 1):
                    if tok.upper().startswith("E"):
                        if not relative or not re.fullmatch(r"E[+-]?(?:\d+(?:\.\d*)?|\.\d+)", tok, re.I):
                            raise ValueError("Physical syringe printing requires valid relative E commands (M83).")
                        if reverse:
                            tokens[i] = f"E{-float(tok[1:]):.7f}"
                code = " ".join(tokens)
        result.append(code + sep + comment)
    return "\n".join(result) + "\n"

def build_first_lattice(syringe_diameter_mm=14.5, e_steps_calibrated=False, motor_direction_verified=False):
    cx, cy = WORKSPACE_CENTER_X_MM, WORKSPACE_CENTER_Y_MM
    x0,x1,y0,y1 = cx-12,cx+12,cy-12,cy+12
    ratio=e_per_path_mm(bead_width_mm=1.8,layer_height_mm=0.8,syringe_inner_diameter_mm=syringe_diameter_mm)
    lines=["; Logical positive E - controller maps motor direction","G90","M104 S0","M140 S0","G28","M400","G0 Z10 F300","M83","M302 S0"]
    total=0.0
    for layer in range(3):
        z=.8*(layer+1)
        lines.append(f";LAYER:{layer}")
        for i in range(5):
            a,b=((x0,y0+6*i),(x1,y0+6*i)) if layer%2==0 else ((x0+6*i,y0),(x0+6*i,y1))
            if i%2:
                a,b=b,a
            e=math.dist(a,b)*ratio
            total+=e
            lines.extend([f"G0 Z{z+1:.4f} F120",f"G0 X{a[0]:.4f} Y{a[1]:.4f} F600",f"G0 Z{z:.4f} F120",f"G1 X{b[0]:.4f} Y{b[1]:.4f} E{e:.7f} F60","M400"])
    lines.extend(["G0 Z10 F120",f"G0 X{cx:g} Y{cy:g} F600","M400","M114"])
    gcode="\n".join(lines)+"\n"
    validate_print_workspace(gcode)
    plan=parse_gcode(gcode,"first_lattice_14G.gcode")
    volume=total*syringe_area_mm2(syringe_diameter_mm)/1000
    preflight=build_preflight(model_size_mm=[25.8,25.8,2.4],bounds_mm=plan["bounds_mm"],estimated_volume_ml=volume,syringe_capacity_ml=10,unsupported_ratio=0.0,support_strategy="self_supporting",e_steps_calibrated=e_steps_calibrated,motor_direction_verified=motor_direction_verified)
    advisories=[{"level":"warning","code":"lattice_bridging","message":"Intentional crossing strands bridge nominal 4.2 mm pores. Bridging is experimentally unvalidated; inspect every layer and stop on collapse."}]
    plan["slicer"]={"engine":"VT lattice generator","model_size_mm":[25.8,25.8,2.4],"generated_layers":3,"contour_segments":15,"infill_segments":0,"e_per_xy_mm":ratio,"estimated_plunger_travel_mm":total,"estimated_volume_ml":volume,"temperature_mode":"ambient","crosslink_mode":"post_print","support_strategy":"self_supporting","material_profile":{"alginate_percent_wv":3.0},"process_advisories":advisories,"preflight":preflight,"needle_inner_diameter_mm":1.6,"syringe_diameter_mm":syringe_diameter_mm,"layer_height_mm":0.8,"bead_width_mm":1.8}
    save_plan(plan)
    return {"filename":plan["filename"],"gcode":gcode,"plan":plan,"summary":plan["slicer"],"preflight":preflight,"advisories":advisories}


def build_line_test(syringe_diameter_mm=14.5, e_steps_calibrated=False,
                    motor_direction_verified=False, nozzle_gap_mm=0.8, purge_feed_mm_min=2):
    """Sacrificial prime strand, then six measured single-layer strands."""
    if not 0.4 <= nozzle_gap_mm <= 1.2 or not 1 <= syringe_diameter_mm <= 50:
        raise ValueError("Use a verified 0.4–1.2 mm nozzle gap and valid syringe diameter.")
    cx, cy = WORKSPACE_CENTER_X_MM, WORKSPACE_CENTER_Y_MM
    ratio = e_per_path_mm(bead_width_mm=1.8, layer_height_mm=0.8,
                         syringe_inner_diameter_mm=syringe_diameter_mm)
    x0, x1 = cx-10, cx+10
    lines = ["; VT line commissioning: logical positive E", "G90", "M104 S0",
             "M140 S0", "G28", "M400", "G0 Z10 F300", "M83", "M302 S0", ";LAYER:0"]
    if purge_feed_mm_min not in (2, 20):
        raise ValueError("Select 2 mm/min or validated experimental 20 mm/min purge.")
    # Separate raised purge location, away from all measured strands.
    purge_x, purge_y = cx-15, cy-42
    purge = {"role":"stationary_purge", "plunger_travel_mm":1.0,
             "plunger_feed_mm_min":purge_feed_mm_min, "x_mm":purge_x, "y_mm":purge_y,
             "z_mm":10.0, "volume_ml":syringe_area_mm2(syringe_diameter_mm)/1000,
             "excluded_from_measured_trials":True}
    lines.extend([f"G0 X{purge_x:.4f} Y{purge_y:.4f} F600", "M400", ";PURGE_START"])
    for _ in range(5):
        lines.extend([f"G1 E0.2000000 F{purge_feed_mm_min}", "M400"])
    lines.append(";PURGE_END")
    # Separate the priming strand from the measured trials by 15 mm in Y.
    px0, px1, py = cx-15, cx+15, cy-30
    prime_feed, prime_multiplier = 60, 1.5
    prime_e = (px1-px0)*ratio*prime_multiplier
    prime_rate = ratio*prime_multiplier*prime_feed
    if prime_rate > 2.2:
        raise ValueError("Priming rate exceeds the commissioning limit.")
    prime = {"role": "sacrificial_prime", "length_mm": px1-px0,
             "x_start_mm": px0, "x_end_mm": px1, "y_mm": py,
             "z_mm": nozzle_gap_mm, "print_feed_mm_min": prime_feed,
             "extrusion_multiplier": prime_multiplier, "plunger_feed_mm_min": prime_rate,
             "plunger_travel_mm": prime_e,
             "volume_ml": prime_e*syringe_area_mm2(syringe_diameter_mm)/1000,
             "excluded_from_measured_trials": True}
    lines.extend([";PRIME_START", f"G0 X{px0:.4f} Y{py:.4f} F600",
                  f"G0 Z{nozzle_gap_mm:.4f} F120",
                  f"G1 X{px1:.4f} Y{py:.4f} E{prime_e:.7f} F{prime_feed}", "M400",
                  f"G0 Z{nozzle_gap_mm+2:.4f} F120", "M400", ";PRIME_CHECK"])
    trials = []
    total = prime_e + 1.0
    for i, (feed, multiplier) in enumerate([(60,1), (60,1.5), (60,2),
                                              (120,1), (120,1.5), (120,2)]):
        y = cy-15+6*i
        e = (x1-x0)*ratio*multiplier
        plunger_feed = ratio*multiplier*feed
        if plunger_feed > 2.2:
            raise ValueError("Line-test plunger rate exceeds 2.2 mm/min commissioning limit; check syringe diameter.")
        total += e
        trials.append({"line": i+1, "x_start_mm": x0, "x_end_mm": x1, "y_mm": y,
                       "z_mm": nozzle_gap_mm, "print_feed_mm_min": feed,
                       "extrusion_multiplier": multiplier, "plunger_feed_mm_min": plunger_feed,
                       "plunger_travel_mm": e, "volume_ml": e*syringe_area_mm2(syringe_diameter_mm)/1000})
        lines.extend([f";TRIAL:{i+1} speed={feed} multiplier={multiplier}",
                      f"G0 Z{nozzle_gap_mm+2:.4f} F120",
                      f"G0 X{x0:.4f} Y{y:.4f} F600",
                      f"G0 Z{nozzle_gap_mm:.4f} F120",
                      f"G1 X{x1:.4f} Y{y:.4f} E{e:.7f} F{feed}", "M400"])
    lines.extend(["G0 Z10 F120", f"G0 X{cx:g} Y{cy:g} F600", "M400", "M114"])
    gcode = "\n".join(lines)+"\n"
    validate_print_workspace(gcode)
    plan = parse_gcode(gcode, "line_test_14G.gcode")
    volume = total*syringe_area_mm2(syringe_diameter_mm)/1000
    preflight = build_preflight(model_size_mm=[32.7,47.25,0.8],
        bounds_mm=plan["bounds_mm"], estimated_volume_ml=volume, syringe_capacity_ml=10,
        unsupported_ratio=0.0, support_strategy="self_supporting",
        e_steps_calibrated=e_steps_calibrated, motor_direction_verified=motor_direction_verified)
    advisories = [{"level":"warning","code":"line_commissioning",
        "message":"Confirm open-outlet flow before starting. The sacrificial prime line is followed by a supervised pause: resume only if its end shows steady deposition. Stop on binding, pressure buildup, no flow or unexpected contact. Verify bed Z origin and gap physically; no automatic leveling."}]
    plan["slicer"] = {"engine":"VT line test generator","model_size_mm":[32.7,47.25,0.8],
        "generated_layers":1,"contour_segments":7,"infill_segments":0,
        "priming_line":prime,"stationary_purge":purge,"measured_strand_count":6,
        "estimated_plunger_travel_mm":total,"estimated_volume_ml":volume,
        "temperature_mode":"ambient","support_strategy":"self_supporting",
        "syringe_diameter_mm":syringe_diameter_mm,"needle_inner_diameter_mm":1.6,
        "layer_height_mm":0.8,"bead_width_mm":1.8,"nozzle_gap_mm":nozzle_gap_mm,
        "line_trials":trials,"process_advisories":advisories,"preflight":preflight}
    save_plan(plan)
    return {"filename":plan["filename"],"gcode":gcode,"plan":plan,
            "summary":plan["slicer"],"preflight":preflight,"advisories":advisories}
