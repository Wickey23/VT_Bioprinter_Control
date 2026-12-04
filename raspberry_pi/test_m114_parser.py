"""Hardware-free regression test for the Marlin position parser.

Extract only the parser via AST so the test requires no hardware dependencies.
"""
import ast
import re
from pathlib import Path

source = Path(__file__).parent / "webapp" / "app.py"
tree = ast.parse(source.read_text(encoding="utf-8"))
func = next(node for node in tree.body if isinstance(node, ast.FunctionDef) and node.name == "parse_m114_response")
scope = {"re": re}
exec(compile(ast.Module(body=[func], type_ignores=[]), str(source), "exec"), scope)
parse = scope["parse_m114_response"]
assert parse(["X:110.00 Y:110.00 Z:10.00 E:1.00 Count X:8800 Y:8800 Z:4000", "ok"]) == {"x": 110.0, "y": 110.0, "z": 10.0, "e": 1.0}
assert parse(["echo:busy: processing", "X:-5.00 Y:-1.00 Z:0.00 E:1.00 Count X:-400 Y:-80 Z:0", "ok"]) == {"x": -5.0, "y": -1.0, "z": 0.0, "e": 1.0}
try:
    parse(["ok"])
except ValueError:
    pass
else:
    raise AssertionError("Missing coordinates must be rejected")
print("PASS: Marlin M114 parser regression")
