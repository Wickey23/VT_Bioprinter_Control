"""Bounded syringe segment planning; units are plunger mm and mm/min."""
SPEEDS = (1, 2, 3, 5, 10, 15, 20)
RUN_LIMITS_MM = (0.5, 1.0, 2.0)

def run_speed(requested, mode):
    if requested not in SPEEDS:
        raise ValueError("Choose 1, 2, 3, 5, 10, 15 or 20 mm/min.")
    if mode == "water":
        return 1
    if mode != "unloaded":
        raise ValueError("Unknown syringe test mode.")
    return requested

def next_run_segment_mm(remaining_mm, feed_mm_min):
    # About 3 seconds of commanded travel at any permitted speed; never
    # enqueue more than 0.2 mm or the remaining permitted stroke.
    if feed_mm_min not in SPEEDS:
        raise ValueError("Invalid syringe speed.")
    return round(min(max(remaining_mm, 0.0), 0.2, feed_mm_min * 0.05), 4)
