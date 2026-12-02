class_name BuildingVisual
extends Node3D
## 3D view of a placed structure: wall, door, floor, chest, campfire, torch.
## Doors swing open, chest lids tilt, flames flicker - state comes from the
## 2D building node via world3d.gd.

var type := "wall"
var mat: ShaderMaterial
var door_pivot: Node3D = null
var chest_pivot: Node3D = null
var flame: MeshInstance3D = null
var light: OmniLight3D = null

var _time := randf() * 10.0
var _flame_scale := 1.0


func _init(p_type: String) -> void:
	type = p_type
	mat = V3.vc_owned()
	match type:
		"wall":
			_mesh("wall")
		"door":
			_mesh("door")
			door_pivot = Node3D.new()
			door_pivot.position = Vector3(-13, 0, 0)
			add_child(door_pivot)
			var panel := MeshInstance3D.new()
			panel.mesh = V3.building_mesh("door_panel")
			panel.material_override = mat
			panel.position = Vector3(13, 0, 0)
			door_pivot.add_child(panel)
		"floor":
			_mesh("floor")
			position.y += 0.15
		"chest":
			_mesh("chest")
			chest_pivot = Node3D.new()
			chest_pivot.position = Vector3(0, 13, -8)
			add_child(chest_pivot)
			var lid := MeshInstance3D.new()
			lid.mesh = V3.building_mesh("chest_lid")
			lid.material_override = mat
			chest_pivot.add_child(lid)
		"campfire":
			_mesh("campfire")
			_add_flame(6.5, 13.0, 4.0, 90.0)
		"torch":
			_mesh("torch")
			_add_flame(3.2, 9.0, 34.0, 70.0)
		_:
			_mesh("wall")


func _mesh(key: String) -> void:
	var mi := MeshInstance3D.new()
	mi.mesh = V3.building_mesh(key)
	mi.material_override = mat
	add_child(mi)


func _add_flame(r: float, h: float, y: float, light_range: float) -> void:
	flame = MeshInstance3D.new()
	flame.mesh = V3.flame_mesh(r, h)
	flame.position = Vector3(0, y, 0)
	add_child(flame)
	light = OmniLight3D.new()
	light.position = Vector3(0, y + h * 0.4, 0)
	light.light_color = Color(1.0, 0.7, 0.4)
	light.omni_range = light_range
	light.light_energy = 0.0
	add_child(light)


## Door / chest / campfire state changed (0 closed, 1 open / lit).
func set_state(s: int) -> void:
	var open := s == 1
	if door_pivot != null:
		var tween := create_tween()
		tween.tween_property(door_pivot, "rotation:y", 1.9 if open else 0.0, 0.25).set_trans(Tween.TRANS_QUAD).set_ease(Tween.EASE_OUT)
	if chest_pivot != null:
		var tween := create_tween()
		tween.tween_property(chest_pivot, "rotation:x", -1.2 if open else 0.0, 0.2).set_trans(Tween.TRANS_QUAD).set_ease(Tween.EASE_OUT)


## Damage flash (red emission), fades out in tick().
func flash() -> void:
	_flash = 1.0
	V3.set_flash(mat, 0.9, Color(0.95, 0.3, 0.25))


var _flash := 0.0


func _process(delta: float) -> void:
	if _flash > 0.0:
		_flash = maxf(0.0, _flash - delta / 0.22)
		V3.set_flash(mat, 0.9 * _flash, Color(0.95, 0.3, 0.25))


## Every frame from world3d (flames + light flicker at night).
func tick(dt: float, night: float) -> void:
	if flame == null or light == null:
		return
	_time += dt
	_flame_scale = 1.0 + 0.15 * sin(_time * 9.0) + 0.08 * sin(_time * 23.7)
	flame.scale = Vector3(_flame_scale, 1.0 + 0.25 * sin(_time * 7.3), _flame_scale)
	var base := 1.25 if type == "campfire" else 0.9
	var lit := 1.0
	light.light_energy = base * night * lit * (1.0 + 0.12 * sin(_time * 11.0) + 0.06 * sin(_time * 23.7))
	flame.visible = true
