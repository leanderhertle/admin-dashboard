"""Startet PyInstaller (gleiche Argumente wie 'py -m PyInstaller ...') und erweitert vorher das Startbildschirm-Skript
um einen animierten Ladebalken. app.py schiebt den Balken per pyi_splash.update_text("<Prozent>") weiter; ohne
Meldung läuft er von selbst langsam Richtung 90 %, damit er nie stillsteht."""
import sys

import PyInstaller.building.splash_templates as T
from PyInstaller.__main__ import run

PROGRESS_TCL = r"""
# ---- Ladebalken (Admin Dashboard) ----
set _pb_x0 143
set _pb_x1 418
set _pb_y 147
.root.canvas create line $_pb_x0 $_pb_y $_pb_x1 $_pb_y -width 6 -capstyle round -fill #2e2a55 -tag pbtrack
.root.canvas create line $_pb_x0 $_pb_y $_pb_x0 $_pb_y -width 6 -capstyle round -fill #8b7bff -tag pbfill
.root.canvas create line -50 -50 -50 -50 -width 6 -capstyle round -fill #d6d0ff -tag pbglint
set _pb_cur 0.0
set _pb_target 0.0
set _pb_auto 0.0
set _pb_t 0
proc _pb_text {args} {
    global status_text _pb_target
    if {[string is double -strict $status_text]} {
        set v [expr {$status_text / 100.0}]
        if {$v > $_pb_target} { set _pb_target $v }
    }
}
trace add variable status_text write _pb_text
proc _pb_tick {} {
    global _pb_cur _pb_target _pb_auto _pb_x0 _pb_x1 _pb_y _pb_t
    set _pb_auto [expr {$_pb_auto + (0.9 - $_pb_auto) * 0.006}]
    set goal [expr {max($_pb_target, $_pb_auto)}]
    set _pb_cur [expr {$_pb_cur + ($goal - $_pb_cur) * 0.1}]
    set x [expr {$_pb_x0 + ($_pb_x1 - $_pb_x0) * $_pb_cur}]
    .root.canvas coords pbfill $_pb_x0 $_pb_y $x $_pb_y
    incr _pb_t
    set len [expr {$x - $_pb_x0}]
    if {$len > 30} {
        set gx [expr {$_pb_x0 + fmod($_pb_t * 2.5, $len + 80) - 40}]
        set g0 [expr {max($_pb_x0, $gx - 14)}]
        set g1 [expr {min($x, $gx + 14)}]
        if {$g1 > $g0} {
            .root.canvas coords pbglint $g0 $_pb_y $g1 $_pb_y
        } else {
            .root.canvas coords pbglint -50 -50 -50 -50
        }
    }
    after 16 _pb_tick
}
after 16 _pb_tick
"""

T.raise_window = T.raise_window + PROGRESS_TCL

if __name__ == "__main__":
    run(sys.argv[1:])
