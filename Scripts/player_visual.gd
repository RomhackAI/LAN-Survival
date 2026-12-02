class_name PlayerVisual
extends Node3D
## 3D avatar for a player. Built from shared box meshes; the rig animates
## itself from the state world3d.gd pulls out of the 2D player every frame.
##
## The rig faces +Z (the game's "down" direction); yaw rotates it.

const PANTS := Color(0.24, 0.22, 0.30)
const SKIN := Color(0.93, 0.76, 0.60)
const HAIR := Color(0.26, 0.19, 0.13)

var model: Node3D
var leg_l: Node3D
var leg_r: Node3D
var arm_l: Node3D
var arm_r: Node3D
var light: OmniLight3D
var label: Label3D
var hp_bg: Sprite3D
var hp_fill: Sprite3D
var slash: MeshInstance3D
var slash_mat: StandardMaterial3D
var held: Sprite3D

var _phase := 0.0
var _yaw := PI
var _dead := false
var _label_text := ""
var _held_tex: Texture2D = null
var _last_pos := Vector3.INF
var _white: Texture2D


func _init(shirt: Color) -> void:
	_white = load("res://Assets/Fx/white.png")
	var shirt_mat := V3.flat(shirt)
	var pants_mat := V3.flat(PANTS)
	var skin_mat := V3.flat(SKIN)
	var hair_mat := V3.flat(HAIR)

	model = Node3D.new()
	model.name = "Model"
	add_child(model)

	_add_part(model, "Torso", V3.box_mesh(Vector3(15, 13, 8)), shirt_mat, Vector3(0, 18.5, 0))
	_add_part(model, "Head", V3.box_mesh(Vector3(9, 9, 9)), skin_mat, Vector3(0, 29.5, 0))
	_add_part(model, "Hair", V3.box_mesh(Vector3(9.6, 3.2, 9.6)), hair_mat, Vector3(0, 34.2, 0))

	leg_l = _add_limb(model, "LegL", V3.box_mesh(Vector3(6, 12, 6)), pants_mat, Vector3(-3.6, 12, 0))
	leg_r = _add_limb(model, "LegR", V3.box_mesh(Vector3(6, 12, 6)), pants_mat, Vector3(3.6, 12, 0))
	arm_l = _add_limb(model, "ArmL", V3.box_mesh(Vector3(4.5, 12, 5)), shirt_mat, Vector3(-9.7, 23.5, 0))
	arm_r = _add_limb(model, "ArmR", V3.box_mesh(Vector3(4.5, 12, 5)), shirt_mat, Vector3(9.7, 23.5, 0))

	light = OmniLight3D.new()
	light.position = Vector3(0, 30, 0)
	light.light_color = Color(1.0, 0.85, 0.62)
	light.omni_range = 120.0
	light.light_energy = 0.0
	model.add_child(light)

	label = Label3D.new()
	label.position = Vector3(0, 46, 0)
	label.font_size = 12
	label.pixel_size = 1.0
	label.billboard = BaseMaterial3D.BILLBOARD_ENABLED
	label.no_depth_test = true
	label.outline_size = 4
	label.modulate = Color(1, 1, 1, 0.92)
	add_child(label)

	hp_bg = _bar(Color(0.05, 0.05, 0.08, 0.75))
	hp_bg.position = Vector3(0, 41, 0)
	add_child(hp_bg)
	hp_fill = _bar(Color(0.3, 0.8, 0.3))
	hp_fill.position = Vector3(0, 41, 0)
	add_child(hp_fill)

	slash = MeshInstance3D.new()
	slash.mesh = V3.slash_mesh()
	slash_mat = V3.flame_mat().duplicate() as StandardMaterial3D
	slash_mat.albedo_color = Color(1, 1, 1, 0.9)
	slash_mat.emission = Color(1.0, 1.0, 0.85)
	slash_mat.emission_energy_multiplier = 1.1
	slash.material_override = slash_mat
	slash.visible = false
	model.add_child(slash)

	held = Sprite3D.new()
	held.position = Vector3(11, 24, 7)
	held.pixel_size = 1.0
	held.billboard = BaseMaterial3D.BILLBOARD_ENABLED
	held.no_depth_test = true
	held.scale = Vector3(0.75, 0.75, 1)
	model.add_child(held)


func _add_part(parent: Node3D, part_name: String, mesh: Mesh, material: Material, at: Vector3) -> MeshInstance3D:
	var mi := MeshInstance3D.new()
	mi.name = part_name
	mi.mesh = mesh
	mi.material_override = material
	mi.position = at
	parent.add_child(mi)
	return mi


func _add_limb(parent: Node3D, part_name: String, mesh: Mesh, material: Material, at: Vector3) -> Node3D:
	var pivot := Node3D.new()
	pivot.name = part_name
	pivot.position = at
	parent.add_child(pivot)
	var down := -5.5 if part_name.begins_with("Arm") else -6.0
	_add_part(pivot, part_name + "Mesh", mesh, material, Vector3(0, down, 0))
	return pivot


func _bar(color: Color) -> Sprite3D:
	var s := Sprite3D.new()
	s.texture = _white
	s.modulate = color
	s.pixel_size = 1.0 / 4.0          # white.png is 4x4 -> 1 world unit per texel
	s.billboard = BaseMaterial3D.BILLBOARD_ENABLED
	s.no_depth_test = true
	s.scale = Vector3(16, 2.2, 1)
	return s


## Called every frame by world3d with the state of the 2D player.
func tick(dt: float, pos: Vector3, move_speed: float, dead: bool, hp_ratio: float,
		attack_timer: float, aim_yaw: float, pname: String, held_tex: Texture2D,
		night: float, torch: bool) -> void:
	position = pos
	var moving := move_speed > 0.5
	if _last_pos != Vector3.INF and moving:
		var delta := pos - _last_pos
		if delta.length_squared() > 0.0004:
			_yaw = atan2(delta.x, delta.z)
	_last_pos = pos
	if attack_timer > 0.0:
		_yaw = aim_yaw
	rotation.y = _yaw
	_dead = dead

	# walk cycle
	_phase += dt * (2.0 + move_speed * 0.03)
	var swing := sin(_phase) * (0.75 if moving else 0.0)
	leg_l.rotation.x = swing
	leg_r.rotation.x = -swing
	arm_l.rotation.x = -swing * 0.7
	arm_r.rotation.x = swing * 0.7
	model.position.y = absf(sin(_phase)) * 1.4 if moving else 0.0

	# attack: raise the right arm + show the slash arc
	var atk := clampf(attack_timer / 0.22, 0.0, 1.0)
	if atk > 0.0:
		arm_r.rotation.x = -1.9 * atk
		slash.visible = true
		slash.rotation.y = aim_yaw - _yaw - PI * 0.5
		slash.position = Vector3(0, 16, 4)
		slash_mat.albedo_color = Color(1, 1, 1, 0.9 * atk)
	else:
		slash.visible = false

	# death: keel over
	model.rotation.x = lerp_angle(model.rotation.x, PI * 0.45 if dead else 0.0, minf(1.0, 10.0 * dt))

	# held item icon
	if held_tex != _held_tex:
		_held_tex = held_tex
		held.texture = held_tex
		held.visible = held_tex != null

	# torch / personal light at night
	light.light_energy = night * (2.6 if torch else 1.1)
	light.omni_range = 150.0 if torch else 110.0

	# name + hp bar
	var text := ("x_x  " if dead else "") + pname
	if text != _label_text:
		_label_text = text
		label.text = text
	var show_hp := not dead and hp_ratio < 0.995
	hp_bg.visible = show_hp
	hp_fill.visible = show_hp
	if show_hp:
		var ratio := clampf(hp_ratio, 0.02, 1.0)
		hp_fill.scale = Vector3(16.0 * ratio, 2.2, 1)
		hp_fill.position.x = -8.0 * (1.0 - ratio)
		hp_fill.modulate = Color(0.85, 0.2, 0.2) if ratio < 0.35 else Color(0.3, 0.8, 0.3)
