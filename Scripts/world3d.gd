extends Node3D
## The 3D presentation layer.
##
## The 2D world keeps running the authoritative simulation (all netcode,
## physics and gameplay stay untouched) but its canvas is hidden; this node
## mirrors it in real 3D: heightmapped terrain, models, a sun, a follow
## camera, lights and particles. Game coordinates (x, y) map to the ground
## plane (x, z); the terrain height comes from the generator's height array.

const TILE := 32
const SEA := 0.265                     # top of shallow water in height units
const HSCALE := 230.0                  # height units -> world units
const WATER_Y := -0.9
const CAM_DIST := 300.0
const CAM_PITCH := 0.97                # ~55 degrees
const MAP_MARGIN := 90.0

## object type -> MultiMesh key ("bush_*" flips with the picked state)
const OBJ_KEYS := {
	WorldGen.O_TREE: "tree", WorldGen.O_TREE2: "tree2", WorldGen.O_PINE: "pine",
	WorldGen.O_ROCK: "rock", WorldGen.O_ROCK2: "rock2", WorldGen.O_IRON: "iron",
	WorldGen.O_BOULDER: "boulder", WorldGen.O_BUSH: "bush", WorldGen.O_TENT: "tent",
	WorldGen.O_RUIN_WALL: "ruin_wall", WorldGen.O_RUIN_WALL2: "ruin_wall2",
}
const DECOR_TYPES := [
	WorldGen.O_TUFT, WorldGen.O_FLOWER, WorldGen.O_STONE, WorldGen.O_SHELL,
	WorldGen.O_MUSHROOM, WorldGen.O_DRIFT, WorldGen.O_REED,
]

var world: Node2D
var size := 128
var heights := PackedFloat32Array()
var _built := false
var _headless := DisplayServer.get_name() == "headless"

# scene nodes
var camera: Camera3D
var sun: DirectionalLight3D
var sky_mat: ProceduralSkyMaterial
var env: Environment
var night_ambient := Color(0.10, 0.14, 0.27)
var water_mat: StandardMaterial3D
var water_mi: MeshInstance3D
var entities_root: Node3D
var fx_root: Node3D
var ghost: MeshInstance3D

# registries: 2D entity -> visual
var player_v: Dictionary = {}
var enemy_v: Dictionary = {}
var building_v: Dictionary = {}
var drop_v: Dictionary = {}
var _player_speed: Dictionary = {}
var _player_last: Dictionary = {}
var _enemy_last: Dictionary = {}
var _enemy_hp: Dictionary = {}
var _drop_t: Dictionary = {}

# static object multimeshes
var obj_mm: Dictionary = {}            # key -> MultiMeshInstance3D
var obj_cursor: Dictionary = {}        # key -> next never-used instance index
var obj_free: Dictionary = {}          # key -> Array[int] recycled instance indices
var obj_slot: Dictionary = {}          # object id -> [key, index]
var obj_tr: Dictionary = {}            # object id -> base Transform3D
var _shakes: Array = []                # [{id, until}]

# camera rig
var cam_yaw := 0.0
var cam_pitch := CAM_PITCH
var cam_dist := CAM_DIST
var _cam_target := Vector3.INF
var _dragging := false


func _ready() -> void:
	entities_root = Node3D.new()
	entities_root.name = "Entities"
	add_child(entities_root)
	fx_root = Node3D.new()
	fx_root.name = "Fx"
	add_child(fx_root)
	_build_environment()
	_build_camera()
	ghost = MeshInstance3D.new()
	ghost.visible = false
	ghost.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	add_child(ghost)
	cam_dist = CAM_DIST / maxf(0.5, Settings.camera_zoom)


## ---------------------------------------------------------------- environment
func _build_environment() -> void:
	sky_mat = ProceduralSkyMaterial.new()
	sky_mat.sky_top_color = Color(0.19, 0.42, 0.80)
	sky_mat.sky_horizon_color = Color(0.66, 0.80, 0.92)
	sky_mat.ground_bottom_color = Color(0.10, 0.11, 0.14)
	sky_mat.ground_horizon_color = Color(0.30, 0.34, 0.40)
	sky_mat.sun_angle_max = 30.0
	var sky := Sky.new()
	sky.sky_material = sky_mat
	env = Environment.new()
	env.background_mode = Environment.BG_SKY
	env.sky = sky
	env.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR
	env.ambient_light_color = Color(0.50, 0.53, 0.60)
	env.ambient_light_energy = 1.0
	env.fog_enabled = true
	env.fog_density = 0.000045
	env.fog_sky_affect = 0.1
	env.fog_light_color = Color(0.66, 0.80, 0.92)
	var we := WorldEnvironment.new()
	we.environment = env
	add_child(we)
	sun = DirectionalLight3D.new()
	sun.light_color = Color(1.0, 0.97, 0.92)
	sun.light_energy = 1.2
	sun.shadow_enabled = true
	# The compatibility renderer treats everything beyond the shadow camera
	# as shadowed (no sun at all), so this must cover the visible terrain.
	sun.directional_shadow_max_distance = 1800.0
	sun.directional_shadow_fade_start = 0.85
	add_child(sun)


func _build_camera() -> void:
	camera = Camera3D.new()
	camera.fov = 46.0
	camera.near = 0.5
	camera.far = 6000.0
	add_child(camera)
	camera.make_current()


## ---------------------------------------------------------------- world build
## Called by world.gd with the generation dictionary (both host & clients;
## everything is deterministic, so all peers build the same scene).
func build_world(data: Dictionary) -> void:
	size = int(data.size)
	var hq: PackedByteArray = data.get("height_q", PackedByteArray())
	heights.resize(size * size)
	if hq.size() == size * size:
		for i in size * size:
			heights[i] = hq[i] / 255.0
	else:
		heights.fill(0.4)
	var tiles: PackedByteArray = data.tiles
	var map_units := float(size * TILE)

	# terrain
	var terrain := MeshInstance3D.new()
	terrain.name = "Terrain"
	terrain.mesh = V3.terrain_mesh(tiles, heights, size, TILE, SEA, HSCALE)
	add_child(terrain)

	# water plane (plain material: custom shaders mis-sort here, and the
	# colour is animated from the day/night cycle instead)
	var plane := PlaneMesh.new()
	plane.size = Vector2(map_units + 400.0, map_units + 400.0)
	plane.subdivide_width = 96
	plane.subdivide_depth = 96
	water_mat = StandardMaterial3D.new()
	water_mat.albedo_color = Color(0.16, 0.42, 0.58)
	water_mat.roughness = 0.15
	water_mat.metallic = 0.0
	water_mat.specular = 0.5
	water_mat.emission_enabled = true
	water_mat.emission = Color(0.03, 0.08, 0.13)
	water_mat.emission_energy_multiplier = 1.0
	water_mi = MeshInstance3D.new()
	water_mi.mesh = plane
	water_mi.material_override = water_mat
	water_mi.position = Vector3(map_units * 0.5, WATER_Y, map_units * 0.5)
	water_mi.rotation.x = -PI * 0.5
	water_mi.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	add_child(water_mi)

	# static clutter (flowers, tufts, pebbles...) baked into one mesh
	var decor := V3.Baker.new()
	var n: int = data.obj_types.size()
	var cells: PackedInt32Array = data.obj_cells
	for i in n:
		var t: int = data.obj_types[i]
		if t in DECOR_TYPES:
			var p := _cell_pos3(Vector2i(cells[i * 2], cells[i * 2 + 1]))
			V3.bake_decor(decor, t, p, V3._hash2(cells[i * 2], cells[i * 2 + 1]))
	var clutter := MeshInstance3D.new()
	clutter.name = "Clutter"
	clutter.mesh = decor.commit(V3.mat())
	clutter.custom_aabb = AABB(Vector3(0, -50, 0), Vector3(map_units, 300.0, map_units))
	add_child(clutter)

	# MultiMeshes for the interactive object types
	var counts := {}
	var total := 0
	for i in n:
		var key: String = OBJ_KEYS.get(data.obj_types[i], "")
		if not key.is_empty():
			counts[key] = int(counts.get(key, 0)) + 1
			total += 1
	for key in counts:
		for variant in _key_variants(key):
			_alloc_multimesh(variant, int(counts[key]))
	_built = true
	print("[World3D] terrain %dx%d, %d interactive objects, %d decor" % [size, size, total, n - total])


func _key_variants(key: String) -> Array:
	if key == "bush":
		return ["bush_full", "bush_empty"]
	return [key]


func _alloc_multimesh(key: String, count: int) -> void:
	var mm := MultiMesh.new()
	mm.transform_format = MultiMesh.TRANSFORM_3D
	mm.mesh = V3.object_mesh(key)
	mm.instance_count = count
	var hidden := Transform3D(Basis(), Vector3(0, -100000.0, 0))
	for i in count:
		mm.set_instance_transform(i, hidden)
	var mi := MultiMeshInstance3D.new()
	mi.name = "MM_" + key
	mi.multimesh = mm
	mi.custom_aabb = AABB(Vector3(-100.0, -300.0, -100.0), Vector3(size * TILE + 200.0, 900.0, size * TILE + 200.0))
	add_child(mi)
	obj_mm[key] = mi
	obj_cursor[key] = 0


## ---------------------------------------------------------------- height
func ground_y(x: float, z: float) -> float:
	var gx := clampf(x / TILE - 0.5, 0.0, size - 1.001)
	var gz := clampf(z / TILE - 0.5, 0.0, size - 1.001)
	var x0 := int(gx)
	var z0 := int(gz)
	var fx := gx - x0
	var fz := gz - z0
	var h00 := heights[z0 * size + x0]
	var h10 := heights[z0 * size + x0 + 1]
	var h01 := heights[(z0 + 1) * size + x0]
	var h11 := heights[(z0 + 1) * size + x0 + 1]
	var h := lerpf(lerpf(h00, h10, fx), lerpf(h01, h11, fx), fz)
	return (h - SEA) * HSCALE


func _pos3(p: Vector2) -> Vector3:
	return Vector3(p.x, ground_y(p.x, p.y), p.y)


func _cell_pos3(c: Vector2i) -> Vector3:
	var p := Vector2(c.x * TILE + 16.0, c.y * TILE + 16.0)
	return _pos3(p)


## ---------------------------------------------------------------- objects
func _alloc_slot(key: String) -> int:
	if obj_free.has(key) and not obj_free[key].is_empty():
		return obj_free[key].pop_back()
	if not obj_mm.has(key):
		return -1
	var idx: int = obj_cursor.get(key, 0)
	if idx >= obj_mm[key].multimesh.instance_count:
		return -1
	obj_cursor[key] = idx + 1
	return idx


func _release_slot(key: String, idx: int) -> void:
	if not obj_free.has(key):
		obj_free[key] = []
	obj_free[key].append(idx)


func add_object(o: Node2D) -> void:
	if not _built:
		return
	var key: String = OBJ_KEYS.get(o.type, "")
	if key.is_empty():
		return
	if key == "bush":
		key = "bush_full" if o.state == 1 else "bush_empty"
	var idx := _alloc_slot(key)
	if idx < 0:
		return
	var tr := _object_transform(o)
	obj_mm[key].multimesh.set_instance_transform(idx, tr)
	obj_slot[o.id] = [key, idx]
	obj_tr[o.id] = tr


func _object_transform(o: Node2D) -> Transform3D:
	var hash := V3._hash2(o.cell.x, o.cell.y)
	var rng := RandomNumberGenerator.new()
	rng.seed = hash
	var yaw := rng.randf() * TAU
	var scl := 0.86 + rng.randf() * 0.3
	var pos3 := _pos3(o.position)
	return Transform3D(Basis(Vector3.UP, yaw).scaled(Vector3.ONE * scl), pos3)


func remove_object(id: int) -> void:
	if not obj_slot.has(id):
		return
	var slot: Array = obj_slot[id]
	if obj_mm.has(slot[0]):
		obj_mm[slot[0]].multimesh.set_instance_transform(slot[1], Transform3D(Basis(), Vector3(0, -100000.0, 0)))
	_release_slot(slot[0], slot[1])
	obj_slot.erase(id)
	obj_tr.erase(id)


func shake_object(id: int) -> void:
	if not obj_slot.has(id) or not obj_tr.has(id):
		return
	var slot: Array = obj_slot[id]
	var tr: Transform3D = obj_tr[id]
	var bumped := Transform3D(tr.basis, tr.origin + Vector3(randf_range(-2.5, 2.5), 0.5, randf_range(-2.5, 2.5)))
	obj_mm[slot[0]].multimesh.set_instance_transform(slot[1], bumped)
	_shakes.append({"id": id, "until": Time.get_ticks_msec() + 200})


## Berry bush: swap between the full / empty meshes (recycles both slots).
func set_object_state(id: int, state: int) -> void:
	if not obj_slot.has(id):
		return
	var slot: Array = obj_slot[id]
	var from_key: String = slot[0]
	if not from_key.begins_with("bush"):
		return
	var target := "bush_full" if state == 1 else "bush_empty"
	if from_key == target:
		return
	var tr: Transform3D = obj_tr[id]
	remove_object(id)
	var idx := _alloc_slot(target)
	if idx < 0:
		return
	obj_mm[target].multimesh.set_instance_transform(idx, tr)
	obj_slot[id] = [target, idx]
	obj_tr[id] = tr


## ---------------------------------------------------------------- buildings
func add_building(b: Node2D) -> void:
	if not _built:
		return
	var v := BuildingVisual.new(b.type)
	v.position = _pos3(b.position)
	if b.type == "floor":
		v.position = _cell_pos3(b.cell) + Vector3(0, 0.15, 0)
	entities_root.add_child(v)
	v.set_state(b.state)
	building_v[b] = v


func remove_building(b: Node2D) -> void:
	if building_v.has(b):
		building_v[b].queue_free()
		building_v.erase(b)


func set_building_state(b: Node2D, state: int) -> void:
	if building_v.has(b):
		building_v[b].set_state(state)


func flash_building(b: Node2D) -> void:
	if building_v.has(b):
		building_v[b].flash()


## ---------------------------------------------------------------- enemies
func add_enemy(e: Node2D) -> void:
	if not _built:
		return
	var v := EnemyVisual.new(e.kind)
	v.position = _pos3(e.position)
	entities_root.add_child(v)
	enemy_v[e] = v
	_enemy_last[e] = e.position
	_enemy_hp[e] = e.hp


func remove_enemy(e: Node2D) -> void:
	if enemy_v.has(e):
		enemy_v[e].queue_free()
		enemy_v.erase(e)
		_enemy_last.erase(e)
		_enemy_hp.erase(e)


## ---------------------------------------------------------------- players
func add_player(p: Node2D) -> void:
	if not _built:
		return
	var v := PlayerVisual.new(V3.SHIRT_COLORS[p.color % V3.SHIRT_COLORS.size()])
	v.position = _pos3(p.position)
	entities_root.add_child(v)
	player_v[p] = v
	_player_last[p] = p.position
	_player_speed[p] = 0.0


func remove_player(p: Node2D) -> void:
	if player_v.has(p):
		player_v[p].queue_free()
		player_v.erase(p)
		_player_last.erase(p)
		_player_speed.erase(p)


## ---------------------------------------------------------------- drops
func add_drop(d: Node2D) -> void:
	if not _built:
		return
	var s := Sprite3D.new()
	s.texture = d.sprite.texture
	s.pixel_size = 1.0
	s.scale = Vector3(0.8, 0.8, 1)
	s.billboard = BaseMaterial3D.BILLBOARD_ENABLED
	s.position = _pos3(d.position) + Vector3(0, 11, 0)
	s.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	entities_root.add_child(s)
	drop_v[d] = s
	_drop_t[d] = randf() * TAU


func remove_drop(d: Node2D) -> void:
	if drop_v.has(d):
		drop_v[d].queue_free()
		drop_v.erase(d)
		_drop_t.erase(d)


## ---------------------------------------------------------------- fx
func burst(pos: Vector2, color: Color, count: int, speed := 90.0) -> void:
	if _headless or not _built:
		return
	var pt := CPUParticles3D.new()
	var bits := SphereMesh.new()
	bits.radius = 1.6
	bits.height = 3.2
	pt.mesh = bits
	pt.amount = count
	pt.lifetime = 0.45
	pt.one_shot = true
	pt.explosiveness = 1.0
	pt.direction = Vector3(0, 1, 0)
	pt.spread = 70.0
	pt.initial_velocity_min = speed * 0.5
	pt.initial_velocity_max = speed
	pt.gravity = Vector3(0, -300, 0)
	pt.scale_amount_min = 0.7
	pt.scale_amount_max = 1.2
	pt.color = color
	pt.position = _pos3(pos) + Vector3(0, 8, 0)
	pt.emitting = true
	fx_root.add_child(pt)
	get_tree().create_timer(0.9).timeout.connect(pt.queue_free)


## ---------------------------------------------------------------- ghost
func update_ghost(type: String, cell: Vector2i, ok: bool) -> void:
	if not _built or type.is_empty():
		ghost.visible = false
		return
	var key := type
	if not ["wall", "door", "floor", "chest", "campfire", "torch"].has(type):
		key = "wall"
	ghost.mesh = V3.building_mesh(key)
	ghost.material_override = V3.ghost_mat(ok)
	var p2: Vector2 = world.building_pos(cell) if type != "floor" else world.cell_center(cell)
	ghost.position = _pos3(p2) + Vector3(0, 0.35, 0)
	ghost.visible = true


## ---------------------------------------------------------------- mouse
## Project the mouse cursor onto the terrain -> game (2D) coordinates.
func mouse_ground_pos() -> Vector2:
	if not _built or camera == null:
		return Vector2.ZERO
	var vp := get_viewport()
	var mp := vp.get_mouse_position()
	var origin := camera.project_ray_origin(mp)
	var dir := camera.project_ray_normal(mp)
	if dir.y > -0.05:
		# aiming above the horizon: walk far along the ray and clamp to the map
		var far := origin + dir * 4000.0
		return _clamp_to_map(Vector2(far.x, far.z))
	var t := 0.0
	var step := 24.0
	var prev := origin
	var cur := origin
	for i in 200:
		t += step
		cur = origin + dir * t
		if cur.y <= ground_y(cur.x, cur.z) + 0.4:
			# refine between prev and cur
			var lo := t - step
			var hi := t
			for j in 8:
				var mid := (lo + hi) * 0.5
				var pm := origin + dir * mid
				if pm.y <= ground_y(pm.x, pm.z) + 0.4:
					hi = mid
				else:
					lo = mid
			var p := origin + dir * hi
			return _clamp_to_map(Vector2(p.x, p.z))
		prev = cur
		step = clampf(step * 1.08, 24.0, 60.0)
	var far2 := origin + dir * 4000.0
	return _clamp_to_map(Vector2(far2.x, far2.z))


func _clamp_to_map(p: Vector2) -> Vector2:
	var lim := float(size * TILE)
	return Vector2(clampf(p.x, 0.0, lim), clampf(p.y, 0.0, lim))


## ---------------------------------------------------------------- main loop
func _process(delta: float) -> void:
	if not _built or _headless:
		return
	_update_sky()
	_update_camera(delta)
	_update_players(delta)
	_update_enemies(delta)
	_update_drops(delta)
	_update_buildings(delta)
	_restore_shakes()


func _update_camera(delta: float) -> void:
	if Input.is_action_pressed("zoom_in"):
		cam_dist = clampf(cam_dist - 260.0 * delta, 90.0, 900.0)
	if Input.is_action_pressed("zoom_out"):
		cam_dist = clampf(cam_dist + 260.0 * delta, 90.0, 900.0)
	var lp: Node2D = world.local_player()
	if lp == null:
		return
	var target := _pos3(lp.position) + Vector3(0, 26.0, 0)
	if _cam_target == Vector3.INF or _cam_target.distance_to(target) > 260.0:
		_cam_target = target
	else:
		_cam_target = _cam_target.lerp(target, minf(1.0, 8.0 * delta))
	var lim := float(size * TILE) - MAP_MARGIN
	_cam_target.x = clampf(_cam_target.x, MAP_MARGIN, lim)
	_cam_target.z = clampf(_cam_target.z, MAP_MARGIN, lim)
	var cp := cos(cam_pitch)
	var offset := Vector3(sin(cam_yaw) * cp, sin(cam_pitch), cos(cam_yaw) * cp) * cam_dist
	camera.position = _cam_target + offset
	camera.look_at(_cam_target, Vector3.UP)


func _update_players(delta: float) -> void:
	var night: float = world.day_night.night_factor
	for p in player_v:
		if not is_instance_valid(p):
			continue
		var v: PlayerVisual = player_v[p]
		var pos: Vector2 = p.position
		var last: Vector2 = _player_last.get(p, pos)
		var speed: float = pos.distance_to(last) / maxf(delta, 0.001)
		_player_last[p] = pos
		_player_speed[p] = lerpf(float(_player_speed.get(p, 0.0)), minf(speed, 400.0), 0.3)
		var aim_yaw: float = PI - p.slash.rotation
		v.tick(delta, _pos3(pos), float(_player_speed[p]), p.dead, p.hp / p.max_hp,
			p._attack_timer, aim_yaw, p.player_name, p.held.texture, night, p.held_item == "torch")


func _update_enemies(delta: float) -> void:
	for e in enemy_v:
		if not is_instance_valid(e):
			continue
		var v: EnemyVisual = enemy_v[e]
		var pos: Vector2 = e.position
		var last: Vector2 = _enemy_last.get(e, pos)
		var speed: float = pos.distance_to(last) / maxf(delta, 0.001)
		_enemy_last[e] = pos
		var prev_hp: float = _enemy_hp.get(e, e.hp)
		if e.hp < prev_hp - 0.01 and e.hp > 0.0:
			v.flash()
		_enemy_hp[e] = e.hp
		v.tick(delta, _pos3(pos), speed, e._attacking, e.hp / e.max_hp, e.hp <= 0.0)


func _update_drops(delta: float) -> void:
	for d in drop_v:
		if not is_instance_valid(d):
			continue
		var s: Sprite3D = drop_v[d]
		var t: float = _drop_t.get(d, 0.0) + delta * 3.0
		_drop_t[d] = t
		s.position = _pos3(d.position) + Vector3(0, 11.0 + sin(t) * 2.2, 0)


func _update_buildings(delta: float) -> void:
	var night: float = world.day_night.night_factor
	for b in building_v:
		if not is_instance_valid(b):
			continue
		var v: BuildingVisual = building_v[b]
		if v.flame != null:
			v.tick(delta, night)


func _restore_shakes() -> void:
	if _shakes.is_empty():
		return
	var now := Time.get_ticks_msec()
	var keep: Array = []
	for entry in _shakes:
		if now >= int(entry.until):
			var id: int = entry.id
			if obj_slot.has(id) and obj_tr.has(id):
				var slot: Array = obj_slot[id]
				if obj_mm.has(slot[0]):
					obj_mm[slot[0]].multimesh.set_instance_transform(slot[1], obj_tr[id])
		else:
			keep.append(entry)
	_shakes = keep


## ---------------------------------------------------------------- day / night
func _update_sky() -> void:
	var dn: Node = world.day_night
	var hours: float = dn.time_hours
	var nf: float = dn.night_factor
	# --- sun / moon orbit
	var el: float
	var az: float
	var is_day := nf < 0.5
	if is_day:
		var p := (hours - 6.0) / 12.0
		el = sin(clampf(p, 0.0, 1.0) * PI) * deg_to_rad(72.0)
		az = lerp(deg_to_rad(20.0), deg_to_rad(160.0), clampf(p, 0.0, 1.0))
	else:
		var hours_wrap := hours if hours >= 18.0 else hours + 24.0
		var p := (hours_wrap - 18.0) / 12.0
		el = sin(clampf(p, 0.0, 1.0) * PI) * deg_to_rad(60.0)
		az = lerp(deg_to_rad(200.0), deg_to_rad(340.0), clampf(p, 0.0, 1.0))
	var sun_dir := Vector3(cos(az) * cos(el), sin(el), sin(az) * cos(el))
	var center := Vector3(size * TILE * 0.5, 0, size * TILE * 0.5)
	sun.look_at_from_position(center + sun_dir * 1200.0, center, Vector3.UP)
	# --- light colour / energy
	var horizon_l := el / deg_to_rad(70.0)
	var warm := Color(1.0, 0.72, 0.5).lerp(Color(1.0, 0.97, 0.92), clampf(horizon_l, 0.0, 1.0))
	if is_day:
		sun.light_color = warm
		sun.light_energy = lerpf(0.45, 1.1, clampf(horizon_l, 0.15, 1.0))
	else:
		sun.light_color = Color(0.60, 0.68, 0.95)
		sun.light_energy = 0.4
	# --- sky colours
	var day_top := Color(0.16, 0.40, 0.82)
	var day_hor := Color(0.68, 0.81, 0.92)
	var night_top := Color(0.012, 0.02, 0.055)
	var night_hor := Color(0.05, 0.08, 0.16)
	var top := day_top.lerp(night_top, nf)
	var hor := day_hor.lerp(night_hor, nf)
	var sunset := maxf(maxf(0.0, 1.0 - absf(hours - 18.6) / 1.6), 1.0 - absf(hours - 5.4) / 1.4)
	hor = hor.lerp(Color(0.98, 0.55, 0.30), sunset * 0.75)
	sky_mat.sky_top_color = top
	sky_mat.sky_horizon_color = hor
	sky_mat.ground_bottom_color = Color(0.08, 0.09, 0.12).lerp(Color(0.02, 0.03, 0.05), nf)
	sky_mat.ground_horizon_color = hor.lerp(top, 0.4)
	env.ambient_light_color = top.lerp(hor, 0.5).lerp(night_ambient, nf)
	env.ambient_light_energy = lerpf(0.7, 1.0, nf)
	env.fog_light_color = hor
	# --- water tint
	if water_mat != null:
		var wc := Color(0.18, 0.46, 0.62).lerp(Color(0.03, 0.07, 0.15), nf)
		water_mat.albedo_color = wc
		water_mat.emission = wc * 0.18


## ---------------------------------------------------------------- input
func _unhandled_input(event: InputEvent) -> void:
	if event is InputEventMouseButton and event.button_index == MOUSE_BUTTON_MIDDLE:
		_dragging = event.pressed
	elif event is InputEventMouseMotion and _dragging:
		cam_yaw -= event.relative.x * 0.006
		cam_pitch = clampf(cam_pitch - event.relative.y * 0.005, 0.32, 1.45)
		get_viewport().set_input_as_handled()


## ---------------------------------------------------------------- water

