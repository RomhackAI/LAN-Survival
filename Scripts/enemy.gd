extends CharacterBody2D
## Enemy: wolf, boar or zombie. The host runs the AI in _physics_process and
## broadcasts positions 15x per second; clients only interpolate + animate.

const KINDS := {
	"wolf": {"hp": 40.0, "wander": 55.0, "chase": 125.0, "damage": 10.0, "aggro": 150.0, "night_aggro": 380.0,
		"range": 26.0, "cooldown": 1.0, "drops": [["raw_meat", 1, 2]], "label": "Wolf", "sfx": "wolf", "breaks": false},
	"boar": {"hp": 30.0, "wander": 40.0, "chase": 115.0, "damage": 6.0, "aggro": 0.0, "night_aggro": 0.0,
		"range": 24.0, "cooldown": 1.2, "drops": [["raw_meat", 2, 3]], "label": "Boar", "sfx": "boar", "breaks": false},
	"zombie": {"hp": 60.0, "wander": 45.0, "chase": 80.0, "damage": 12.0, "aggro": 520.0, "night_aggro": 520.0,
		"range": 26.0, "cooldown": 1.3, "drops": [["leaves", 0, 2], ["bandage", 0, 1]], "label": "Zombie", "sfx": "zombie",
		"breaks": true, "building_damage": 15.0},
}
const SHEET_OFFSET := {"wolf": Vector2(0, -15), "boar": Vector2(0, -15), "zombie": Vector2(0, -15)}

var id := -1
var kind := "wolf"
var hp := -1.0
var max_hp := 40.0
var world: Node2D
var reach := 10.0

# ---- host AI state
var _target: Node2D = null
var _wander_dir := Vector2.ZERO
var _wander_timer := 0.0
var _attack_cd := 0.0
var _retarget := 0.0
var _provoked_peer := 0
var _provoked_timer := 0.0
var _burn_timer := 0.0
var _sfx_timer := 0.0

# ---- animation / puppet state
var net_pos := Vector2.ZERO
var _net_flags := 0
var _net_hp := 0.0
var _anim := 0.0
var _moving := false
var _flip := false
var _attacking := false

@onready var sprite: Sprite2D = $Sprite2D
@onready var hp_bar: Node2D = $HpBar


func _ready() -> void:
	name = str(id)
	var k: Dictionary = KINDS[kind]
	if hp < 0.0:
		hp = float(k.hp)
	max_hp = float(k.hp)
	_net_hp = hp
	sprite.texture = load("res://Assets/Enemies/%s.png" % kind)
	sprite.hframes = 2
	sprite.offset = SHEET_OFFSET[kind]
	hp_bar.target = self
	net_pos = position
	_wander_timer = randf() * 3.0
	_attack_cd = randf() * 0.6
	var is_host := Network.is_server()
	set_physics_process(is_host)
	set_process(not is_host)
	if is_host and randf() < 0.2:
		_sfx_timer = randf_range(1.0, 4.0)


## ------------------------------------------------------------------ host AI
func _physics_process(delta: float) -> void:
	if hp <= 0.0:
		return
	var k: Dictionary = KINDS[kind]
	_attack_cd -= delta
	_retarget -= delta
	_provoked_timer -= delta
	_sfx_timer -= delta
	# zombies burn in daylight
	if kind == "zombie" and not world.day_night.is_night():
		hp -= 14.0 * delta
		_burn_timer -= delta
		if _burn_timer <= 0.0:
			_burn_timer = 0.5
			world.fx.rpc("burn", position)
		if hp <= 0.0:
			world.on_enemy_died(self)
			return
	if _retarget <= 0.0:
		_retarget = 0.4
		_pick_target()
	var speed := 0.0
	var dir := Vector2.ZERO
	_attacking = false
	if _target != null and is_instance_valid(_target):
		var to: Vector2 = _target.position - position
		if to.length() <= float(k.range) + 6.0:
			_attacking = true
			if _attack_cd <= 0.0:
				_attack_cd = float(k.cooldown)
				world.damage_player(_target.peer_id, float(k.damage))
				velocity = to.normalized() * 60.0
		else:
			dir = to.normalized()
			speed = float(k.chase) * (1.15 if kind == "wolf" and world.day_night.is_night() else 1.0)
	else:
		_wander_timer -= delta
		if _wander_timer <= 0.0:
			_wander_timer = randf_range(1.5, 4.5)
			_wander_dir = Vector2.ZERO if randf() < 0.35 else Vector2.RIGHT.rotated(randf() * TAU)
		dir = _wander_dir
		speed = float(k.wander)
		# during the day the wildlife keeps away from the spawn camp (safe zone)
		if kind != "zombie" and not world.day_night.is_night():
			var to_spawn: Vector2 = world.cell_center(world.spawn_cell) - position
			if to_spawn.length() < 260.0:
				dir = -to_spawn.normalized()
				speed = float(k.wander)
	velocity = dir * speed
	move_and_slide()
	# blocked by a building -> zombies smash it
	if k.breaks and get_slide_collision_count() > 0:
		for i in get_slide_collision_count():
			var body: Object = get_slide_collision(i).get_collider()
			if body is Building and _attack_cd <= 0.0:
				_attack_cd = float(k.cooldown)
				_attacking = true
				world.damage_building(body.id, float(k.building_damage))
				break
	_moving = velocity.length() > 5.0
	if absf(velocity.x) > 1.0:
		_flip = velocity.x > 0.0
	_animate(delta)


func _pick_target() -> void:
	var k: Dictionary = KINDS[kind]
	var night: bool = world.day_night.is_night()
	var aggro: float = float(k.night_aggro) if night else float(k.aggro)
	var t: Node2D = null
	if kind == "boar":
		if _provoked_timer > 0.0 and _provoked_peer != 0:
			var p: Node2D = world._get_player(_provoked_peer)
			if p != null and not p.dead:
				t = p
	elif aggro > 0.0:
		t = world.nearest_player(position, aggro)
	if t == null and _target != null and is_instance_valid(_target) and not _target.dead and kind != "boar":
		if _target.position.distance_to(position) < aggro * 1.6:
			return
	_target = t
	if t != null and _sfx_timer <= 0.0:
		_sfx_timer = randf_range(4.0, 9.0)
		world.fx.rpc(str(k.sfx), position)


## Host: a player hit this enemy.
func take_hit(dmg: float, peer: int) -> void:
	if hp <= 0.0:
		return
	hp -= dmg
	if kind == "boar":
		_provoked_peer = peer
		_provoked_timer = 8.0
		_target = world._get_player(peer)
	if _sfx_timer <= 0.0:
		_sfx_timer = 1.5
		world.fx.rpc(str(KINDS[kind].sfx), position)
	if hp <= 0.0:
		world.on_enemy_died(self)
	else:
		_flash()


func get_drops() -> Array:
	var out := []
	for d in KINDS[kind].drops:
		var n := randi_range(int(d[1]), int(d[2]))
		if n > 0:
			out.append([d[0], n])
	return out


func display_name() -> String:
	return str(KINDS[kind].label)


func net_flags() -> int:
	var f := 0
	if _moving:
		f |= 1
	if _flip:
		f |= 2
	if _attacking:
		f |= 4
	return f


## ------------------------------------------------------------------ puppet
func apply_state(pos: Vector2, flags: int, new_hp: float) -> void:
	net_pos = pos
	_net_flags = flags
	if new_hp < _net_hp and new_hp > 0.0:
		_flash()
	_net_hp = new_hp


func _process(delta: float) -> void:
	if position.distance_to(net_pos) > 200.0:
		position = net_pos
	else:
		position = position.lerp(net_pos, minf(1.0, 14.0 * delta))
	hp = _net_hp
	_moving = (_net_flags & 1) != 0
	_flip = (_net_flags & 2) != 0
	_attacking = (_net_flags & 4) != 0
	_animate(delta)


## ------------------------------------------------------------------ shared
func _animate(delta: float) -> void:
	if _moving:
		_anim += delta * 8.0
		sprite.frame = int(_anim) % 2
	else:
		sprite.frame = 0
	sprite.flip_h = _flip
	sprite.position.x = (4.0 if _flip else -4.0) if _attacking else 0.0
	hp_bar.visible = hp < max_hp - 0.5 and hp > 0.0


func _flash() -> void:
	sprite.modulate = Color(2.0, 1.2, 1.2)
	var t := create_tween()
	t.tween_property(sprite, "modulate", Color.WHITE, 0.18)
