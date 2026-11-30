extends Node
## Host-authoritative day / night clock + lighting.
##
##   06:00 sunrise   08:00 day   12:00 midday   18:00 sunset   20:00 night   00:00 midnight
##
## The host advances the clock and broadcasts it every 2 seconds; clients
## advance their own copy at the same rate and snap on sync. One full day is
## DAY_LENGTH real seconds (12 minutes).

const DAY_LENGTH := 720.0

## [hour, CanvasModulate colour, night factor 0..1]
const KEYS := [
	[0.0, Color(0.22, 0.26, 0.45), 1.0],
	[5.0, Color(0.22, 0.26, 0.45), 1.0],
	[6.0, Color(0.62, 0.50, 0.62), 0.6],
	[7.0, Color(0.95, 0.85, 0.78), 0.2],
	[8.0, Color(1.0, 1.0, 1.0), 0.0],
	[17.0, Color(1.0, 1.0, 1.0), 0.0],
	[18.0, Color(1.0, 0.82, 0.62), 0.2],
	[19.5, Color(0.60, 0.45, 0.62), 0.6],
	[20.5, Color(0.30, 0.30, 0.55), 0.9],
	[21.0, Color(0.22, 0.26, 0.45), 1.0],
	[24.0, Color(0.22, 0.26, 0.45), 1.0],
]

var time_hours := 8.0
var day := 1
var night_factor := 0.0
var server := false

var _sync_timer := 0.0
var _prev_hours := 8.0

@onready var world: Node2D = get_parent()
@onready var modulate_node: CanvasModulate = get_parent().get_node("CanvasModulate")


func _ready() -> void:
	_update_lighting()


func _process(delta: float) -> void:
	if not world.world_ready:
		return
	time_hours += delta / DAY_LENGTH * 24.0
	if time_hours >= 24.0:
		time_hours -= 24.0
	if _prev_hours < 6.0 and time_hours >= 6.0:
		day += 1
	_prev_hours = time_hours
	_update_lighting()
	world.hud.update_clock()
	if server:
		_sync_timer += delta
		if _sync_timer >= 2.0:
			_sync_timer = 0.0
			world.sync_time.rpc(time_hours, day)


func set_time(hours: float, d: int) -> void:
	time_hours = clampf(hours, 0.0, 23.999)
	day = d
	_prev_hours = time_hours
	_update_lighting()


## Snap to the host's clock (world.sync_time RPC, host runs it locally too).
func apply_sync(hours: float, d: int) -> void:
	set_time(hours, d)


func is_night() -> bool:
	return time_hours >= 20.0 or time_hours < 6.0


func clock_text() -> String:
	return "%02d:%02d" % [int(time_hours), int(fmod(time_hours, 1.0) * 60.0)]


func phase_text() -> String:
	if time_hours >= 6.0 and time_hours < 8.0:
		return "Sunrise"
	if time_hours >= 18.0 and time_hours < 20.0:
		return "Sunset"
	if is_night():
		return "Night"
	if time_hours >= 11.0 and time_hours < 14.0:
		return "Midday"
	return "Day"


func _update_lighting() -> void:
	var c: Color = KEYS[0][1]
	var nf: float = KEYS[0][2]
	for i in range(KEYS.size() - 1):
		var a: Array = KEYS[i]
		var b: Array = KEYS[i + 1]
		if float(a[0]) <= time_hours and time_hours <= float(b[0]):
			var t := (time_hours - float(a[0])) / maxf(0.001, float(b[0]) - float(a[0]))
			c = (a[1] as Color).lerp(b[1], t)
			nf = lerpf(float(a[2]), float(b[2]), t)
			break
	modulate_node.color = c
	night_factor = nf
