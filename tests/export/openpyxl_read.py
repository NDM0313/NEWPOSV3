"""Independent read of an XLSX produced by the JSZip writer. No SheetJS."""
import sys
from openpyxl import load_workbook

path = sys.argv[1]
wb = load_workbook(path, data_only=False)
ws = wb.active
assert ws["A1"].value == "Phone"
assert ws["B1"].value == "Amount"
assert ws["C1"].value == "When"
# Leading zeros stay text.
assert ws["A2"].data_type == "s"
assert str(ws["A2"].value) == "03001234567"
# Numeric amount, including a negative, is a number and not a formula.
assert ws["B2"].data_type == "n"
assert ws["B2"].value == -12.5
assert ws["B3"].data_type == "n"
assert abs(ws["B3"].value - 0.0000001) < 1e-12
# ISO datetime is an Excel date, not text.
assert ws["C2"].data_type in ("n", "d")
assert str(ws["C2"].number_format).startswith("yyyy-mm-dd")
# Opening label on a date column stays text.
assert ws["C3"].data_type == "s"
assert ws["C3"].value == "Opening"
# Formula-like text is stored as text, and the characters are unchanged.
assert ws["A3"].data_type == "s"
assert ws["A3"].value == "=1+1"
# Long digit id stays text.
assert str(ws["A4"].value) == "12345678901234567890"
assert ws["C4"].data_type == "s"
assert ws["C4"].value == "2026-02-31"
# Quantity and FX rate stay exact numbers.
assert ws["D1"].value == "Qty"
assert ws["D2"].data_type == "n"
assert abs(ws["D2"].value - 1.125) < 1e-12
assert ws["E2"].data_type == "n"
assert abs(ws["E2"].value - 280.5) < 1e-9
# Calendar date is an Excel date, not a timezone-shifted string.
assert ws["F2"].data_type in ("n", "d")
assert str(ws["F2"].number_format).startswith("yyyy-mm-dd")
print("openpyxl-ok")
