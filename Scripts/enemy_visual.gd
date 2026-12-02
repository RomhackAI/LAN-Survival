class_name EnemyVisual
extends Node3D
## 3D rig for wolves, boars and zombies. All parts are vertex-coloured boxes
## rendered through ONE duplicated vertex-colour material per enemy, so a hit
## flash can tint the whole body at once.

var model: Node3D
var mat: ShaderMaterial
var legs: Array[Node3D] = []
var tail: Node3D = null
var arm_l: Node3D = null
var arm_r: Node3D = null
var hp_bg: Sprite3D
var hp_fill: Sprite3D

var _phase := randf() * TAU
var _yaw := 0.0
var _tick_last := Vector3.ZERO
var _white: Texture2D


func _init(kind: String) -> void:
	_white = load("res://Assets/Fx/white.png")
	mat = V3.vc_owned()
	model = Node3D.new()
	model.name = "Model"
	add_child(model)
	match kind:
		"wolf":
			_part(Vector3(10, 11, 24), Vector3(0, 15, 0), Color(0.52, 0.52, 0.58))            # body
			_part(Vector3(8, 7.5, 8), Vector3(0, 19.5, 14), Color(0.58, 0.58, 0.64))          # head
			_part(Vector3(4, 3.5, 6), Vector3(0, 17.5, 19), Color(0.42, 0.42, 0.46))          # snout
			_part(Vector3(2.5, 3.5, 2.5), Vector3(-3, 24, 13), Color(0.40, 0.40, 0.46))       # ear
			_part(Vector3(2.5, 3.5, 2.5), Vector3(3, 24, 13), Color(0.40, 0.40, 0.46))        # ear
			tail = _part_pivot(Vector3(3, 3, 11), Vector3(0, 19, -16), Color(0.45, 0.45, 0.50), Vector3(0, 0, -4.5))
			_leg(-4, 7, 3.2, 9.0)
			_leg(4, 7, 3.2, 9.0)
			_leg(-4, -7, 3.2, 9.0)
			_leg(4, -7, 3.2, 9.0)
		"boar":
			_part(Vector3(11, 11, 21), Vector3(0, 13, 0), Color(0.46, 0.33, 0.21))           # body
			_part(Vector3(8, 7, 8), Vector3(0, 14, 12), Color(0.42, 0.30, 0.19))             # head
			_part(Vector3(4.5, 4, 5), Vector3(0, 11.5, 16), Color(0.35, 0.25, 0.15))         # snout
			_part(Vector3(0.9, 2.2, 0.9), Vector3(-2, 10.5, 17), Color(0.93, 0.90, 0.80))    # tusk
			_part(Vector3(0.9, 2.2, 0.9), Vector3(2, 10.5, 17), Color(0.93, 0.90, 0.80))     # tusk
			_leg(-4, 7, 3.4, 7.5)
			_leg(4, 7, 3.4, 7.5)
			_leg(-4, -7, 3.4, 7.5)
			_leg(4, -7, 3.4, 7.5)
		"zombie":
			_part(Vector3(14, 13, 7), Vector3(0, 18.5, 0), Color(0.30, 0.44, 0.30))          # torso
			_part(Vector3(9, 9, 9), Vector3(0, 29.5, 0), Color(0.52, 0.66, 0.44))            # head
			_part(Vector3(4.5, 11, 5), Vector3(0, 32.5, 4.2), Color(0.42, 0.55, 0.38))       # jaw
			arm_l = _part_pivot(Vector3(4.5, 11, 5), Vector3(-9.2, 23.5, 0), Color(0.30, 0.44, 0.30), Vector3(0, -5.0, 0))
			arm_r = _part_pivot(Vector3(4.5, 11, 5), Vector3(9.2, 23.5, 0), Color(0.30, 0.44, 0.30), Vector3(0, -5.0, 0))
			arm_l.rotation.x = -1.35                    # zombie arms reach forward
			arm_r.rotation.x = -1.35
			_leg(-3.6, 0, 5.5, 12.0)
			_leg(3.6, 0, 5.5, 12.0)
		_:
			_part(Vector3(12, 12, 12), Vector3(0, 10, 0), Color(0.5, 0.5, 0.5))
	# health bar above the head
	hp_bg = _bar(Color(0.05, 0.05, 0.08, 0.75))
	hp_bg.position = Vector3(0, 44, 0)
	add_child(hp_bg)
	hp_fill = _bar(Color(0.8, 0.2, 0.2))
	hp_fill.position = Vector3(0, 44, 0)
	add_child(hp_fill)


func _part(size: Vector3, at: Vector3, color: Color) -> MeshInstance3D:
	var mi := MeshInstance3D.new()
	mi.mesh = V3.part_box(size, color)
	mi.material_override = mat
	mi.position = at
	model.add_child(mi)
	return mi


func _part_pivot(size: Vector3, at: Vector3, color: Color, mesh_offset: Vector3) -> Node3D:
	var pivot := Node3D.new()
	pivot.position = at
	model.add_child(pivot)
	var mi := MeshInstance3D.new()
	mi.mesh = V3.part_box(size, color)
	mi.material_override = mat
	mi.position = mesh_offset
	pivot.add_child(mi)
	return pivot


func _leg(dx: float, dz: float, w: float, h: float) -> void:
	var pivot := Node3D.new()
	pivot.position = Vector3(dx, h, dz)
	model.add_child(pivot)
	var mi := MeshInstance3D.new()
	mi.mesh = V3.part_box(Vector3(w, h, w), Color(0.3, 0.3, 0.33))
	mi.material_override = mat
	mi.position = Vector3(0, -h * 0.5, 0)
	pivot.add_child(mi)
	legs.append(pivot)


func _bar(color: Color) -> Sprite3D:
	var s := Sprite3D.new()
	s.texture = _white
	s.modulate = color
	s.pixel_size = 1.0 / 4.0
	s.billboard = BaseMaterial3D.BILLBOARD_ENABLED
	s.no_depth_test = true
	s.scale = Vector3(14, 2.0, 1)
	return s


## Every frame from world3d.
func tick(dt: float, pos: Vector3, move_speed: float, attacking: bool, hp_ratio: float, dead: bool) -> void:
	tick_flash(dt)
	position = pos
	var moving := move_speed > 0.5
	if moving:
		var d := pos - _tick_last
		if d.length_squared() > 0.0004:
			_yaw = atan2(d.x, d.z)
	_tick_last = pos
	rotation.y = _yaw
	_phase += dt * (2.5 + move_speed * 0.03)
	var swing := sin(_phase) * (0.8 if moving else 0.0)
	for i in legs.size():
		legs[i].rotation.x = swing if i % 2 == 0 else -swing
	if tail != null:
		tail.rotation.y = sin(_phase * 1.7) * 0.4
	if attacking:
		model.position.z = lerpf(model.position.z, 4.0, 10.0 * dt)     # lunge
		if arm_l != null:
			arm_l.rotation.x = -1.9 + sin(_phase * 10.0) * 0.2
		if arm_r != null:
			arm_r.rotation.x = -1.9 + sin(_phase * 10.0 + PI) * 0.2
	else:
		model.position.z = lerpf(model.position.z, 0.0, 8.0 * dt)
		if arm_l != null:
			arm_l.rotation.x = -1.35
		if arm_r != null:
			arm_r.rotation.x = -1.35
	model.rotation.x = lerp_angle(model.rotation.x, PI * 0.45 if dead else 0.0, minf(1.0, 8.0 * dt))
	var show_hp := not dead and hp_ratio > 0.0 and hp_ratio < 0.995
	hp_bg.visible = show_hp
	hp_fill.visible = show_hp
	if show_hp:
		var ratio := clampf(hp_ratio, 0.03, 1.0)
		hp_fill.scale = Vector3(14.0 * ratio, 2.0, 1)
		hp_fill.position.x = -7.0 * (1.0 - ratio)


## Hit flash: add a red emission; fades out in tick().
func flash() -> void:
	_flash = 1.0
	V3.set_flash(mat, 1.3 * _flash, Color(0.95, 0.25, 0.25))


var _flash := 0.0


func tick_flash(dt: float) -> void:
	if _flash > 0.0:
		_flash = maxf(0.0, _flash - dt / 0.18)
		V3.set_flash(mat, 1.3 * _flash, Color(0.95, 0.25, 0.25))
