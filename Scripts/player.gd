extends CharacterBody2D
## A player. The owning peer simulates movement locally (responsive controls
## on LAN) and broadcasts position + animation flags 20x per second; every
## other peer interpolates. All game logic (inventory, stats, damage) is
## validated and applied by the host via world.gd.

const SPEED := 170.0
const SEND_INTERVAL := 1.0 / 20.0
const DIR_DOWN := 0
const DIR_UP := 1
const DIR_SIDE := 2
const WALK_FRAMES: Array = [1, 0, 2, 0]

var peer_id := 1
var player_name := "Survivor"
var color := 0
var world: Node2D
var is_local := false
var dead := false
var hp := 100.0
var max_hp := 100.0
var hunger := 100.0
var thirst := 100.0
var held_item := ""
var bot := false                      # automated test pilot (headless LAN tests)

var _facing := DIR_DOWN
var _flip := false
var _moving := false
var _anim_time := 0.0
var _attack_timer := 0.0
var _send_accum := 0.0
var _bot_timer := 0.0
var _bot_dir := Vector2.ZERO

# puppet state (remote players)
var net_pos := Vector2.ZERO
var _net_flags := 0
var _net_was_attacking := false

@onready var sprite: Sprite2D = $Sprite2D
@onready var camera: Camera2D = $Camera2D
@onready var name_label: Label = $NameLabel
@onready var hp_bar: Node2D = $HpBar
@onready var held: Sprite2D = $HeldItem
@onready var slash: Sprite2D = $Slash
@onready var light: PointLight2D = $Light


func _ready() -> void:
	is_local = peer_id == multiplayer.get_unique_id()
	name = str(peer_id)
	sprite.texture = load("res://Assets/Player/player_%d.png" % (color % 8))
	name_label.text = player_name
	hp_bar.target = self
	light.texture = load("res://Assets/Fx/light.png")
	slash.visible = false
	net_pos = position
	if is_local:
		camera.enabled = true
		camera.make_current()
		camera.zoom = Vector2(Settings.camera_zoom, Settings.camera_zoom)
		var map_px: float = world.map_size * world.TILE
		camera.limit_left = 0
		camera.limit_top = 0
		camera.limit_right = int(map_px)
		camera.limit_bottom = int(map_px)
		camera.reset_smoothing()
	else:
		camera.enabled = false
		set_physics_process(false)
	refresh_bars()
	set_held(held_item)


## ------------------------------------------------------------------ local
func _physics_process(delta: float) -> void:
	var ui_blocked: bool = world.inventory_ui.visible or world.pause_menu.visible or world.hud.chat_open
	var input := Vector2.ZERO
	if dead or ui_blocked:
		velocity = Vector2.ZERO
		_moving = false
	else:
		if bot:
			_bot_tick(delta)
			input = _bot_dir
		else:
			input = Input.get_vector("move_left", "move_right", "move_up", "move_down")
		velocity = input * SPEED
		move_and_slide()
		_moving = input.length() > 0.1
		if _moving:
			_update_facing(input)
		if not bot:
			_handle_actions()
	_update_animation(delta)
	_send_state(delta)
	_tick_visuals(delta)
	Sfx.listener_position = global_position


func _process(delta: float) -> void:
	if is_local:
		return
	# remote puppet: interpolate toward the last received state
	if position.distance_to(net_pos) > 160.0:
		position = net_pos
	else:
		position = position.lerp(net_pos, minf(1.0, 12.0 * delta))
	_facing = _net_flags & 3
	_moving = (_net_flags & 4) != 0
	_flip = (_net_flags & 8) != 0
	var attacking := (_net_flags & 16) != 0
	if attacking and not _net_was_attacking:
		_show_slash(true)
	_net_was_attacking = attacking
	_update_animation(delta)
	_tick_visuals(delta)


func _tick_visuals(delta: float) -> void:
	_attack_timer = maxf(0.0, _attack_timer - delta)
	if _attack_timer <= 0.0:
		slash.visible = false
	else:
		slash.modulate.a = _attack_timer / 0.22
	var nf: float = world.day_night.night_factor
	var torch := held_item == "torch"
	light.enabled = nf > 0.03
	light.energy = nf * (1.5 if torch else 0.9)
	light.texture_scale = 2.6 if torch else 2.0
	hp_bar.visible = not dead and hp < max_hp - 0.5


func _update_facing(input: Vector2) -> void:
	if absf(input.x) > absf(input.y):
		_facing = DIR_SIDE
		_flip = input.x > 0.0
	elif input.length() > 0.1:
		_facing = DIR_UP if input.y < 0.0 else DIR_DOWN


func _update_animation(delta: float) -> void:
	if _moving:
		_anim_time += delta * 7.0
		sprite.frame_coords = Vector2i(int(WALK_FRAMES[int(_anim_time) % 4]), _facing)
	else:
		sprite.frame_coords = Vector2i(0, _facing)
	var flip := _flip and _facing == DIR_SIDE
	sprite.flip_h = flip
	held.position = Vector2(-10.0 if flip else 10.0, -15.0)
	sprite.visible = not dead
	held.visible = not dead and held.texture != null
	name_label.text = ("x_x  " if dead else "") + player_name


func _handle_actions() -> void:
	if Input.is_action_just_pressed("interact"):
		var t: Dictionary = world.find_interactable()
		if not t.is_empty():
			world.req_interact(str(t.kind), int(t.id))
	if Input.is_action_just_pressed("attack"):
		_primary_action()
	if Input.is_action_just_pressed("secondary"):
		_secondary_action()
	if Input.is_action_just_pressed("drop"):
		world.req_drop_one()
	for i in 8:
		if Input.is_action_just_pressed("hotbar_%d" % (i + 1)):
			world.req_select(i)
	if Input.is_action_just_pressed("hotbar_next"):
		world.req_select((world.selected_slot + 1) % 8)
	if Input.is_action_just_pressed("hotbar_prev"):
		world.req_select((world.selected_slot + 7) % 8)


## Left click / Space: use whatever is in the selected hotbar slot.
func _primary_action() -> void:
	var item := _selected_item()
	var it := Items.get_item(item)
	var mouse_aim := Input.is_mouse_button_pressed(MOUSE_BUTTON_LEFT)
	_aim_and_slash(mouse_aim)
	if it.has("place"):
		world.req_place(str(it.place), world.cell_of(world.mouse_ground_pos()))
	elif it.has("food") or it.has("drink") or it.has("heal"):
		world.req_use(world.selected_slot)
	else:
		world.req_attack(_aim_vector(mouse_aim))


func _secondary_action() -> void:
	var it := Items.get_item(_selected_item())
	if it.has("food") or it.has("drink") or it.has("heal"):
		_aim_and_slash(false)
		world.req_use(world.selected_slot)


func _aim_vector(mouse: bool) -> Vector2:
	if mouse:
		var to_mouse: Vector2 = world.mouse_ground_pos() - global_position
		if to_mouse.length() > 4.0:
			return to_mouse.normalized()
	match _facing:
		DIR_UP:
			return Vector2.UP
		DIR_SIDE:
			return Vector2.RIGHT if _flip else Vector2.LEFT
	return Vector2.DOWN


func _aim_and_slash(mouse: bool) -> void:
	_show_slash()
	slash.rotation = _aim_vector(mouse).angle() + PI / 2.0


func _show_slash(silent := false) -> void:
	_attack_timer = 0.22
	slash.visible = true
	slash.modulate.a = 1.0
	if not silent:
		Sfx.play("swing", -10.0, 0.15)


func _selected_item() -> String:
	var s = world.inventory.slots[world.selected_slot]
	return str(s.id) if s != null else ""


func _flags() -> int:
	var f := _facing
	if _moving:
		f |= 4
	if _flip and _facing == DIR_SIDE:
		f |= 8
	if _attack_timer > 0.0:
		f |= 16
	return f


func _send_state(delta: float) -> void:
	_send_accum += delta
	if _send_accum < SEND_INTERVAL:
		return
	_send_accum = 0.0
	world.player_state.rpc(position, _flags())


## ------------------------------------------------------------------ remote
func apply_state(pos: Vector2, flags: int) -> void:
	net_pos = pos
	_net_flags = flags


## ------------------------------------------------------------------ shared
func set_held(item: String) -> void:
	held_item = item
	held.texture = Items.get_icon(item)
	held.visible = not dead and held.texture != null


func refresh_bars() -> void:
	hp_bar.queue_redraw()
	hp_bar.visible = not dead and hp < max_hp - 0.5
	name_label.text = ("x_x  " if dead else "") + player_name


func reset_camera() -> void:
	net_pos = position
	camera.reset_smoothing()


## ------------------------------------------------------------------ test bot
## Walks toward the nearest resource and presses E / attacks, crafts when it
## can and says hello once. Used by the headless LAN test (tools/lan_test.sh)
## to exercise the whole network path.
var _bot_age := 0.0
var _bot_said_hello := false


func _bot_tick(delta: float) -> void:
	_bot_age += delta
	_bot_timer -= delta
	if _bot_timer > 0.0:
		return
	_bot_timer = 0.4
	if not _bot_said_hello and _bot_age > 4.0:
		_bot_said_hello = true
		Network.send_chat("hello from %s" % player_name)
	if world.inventory.count_item("wood") >= 5 and world.inventory.count_item("stone") >= 2:
		world.req_craft(0)   # wooden axe
	# fight anything that comes close
	var foe: Node2D = null
	var foe_d := 60.0
	for e in world.enemies.values():
		if position.distance_to(e.position) < foe_d:
			foe_d = position.distance_to(e.position)
			foe = e
	if foe != null:
		_bot_dir = Vector2.ZERO
		_show_slash()
		slash.rotation = (foe.position - position).angle() + PI / 2.0
		world.req_attack(foe.position - position)
		return
	var target: Dictionary = world.find_interactable()
	if str(target.get("kind", "")) == "object":
		_bot_dir = Vector2.ZERO
		world.req_interact("object", int(target.id))
		_aim_and_slash(false)
		world.req_attack(_aim_vector(false))
		return
	if str(target.get("kind", "")) == "drop":
		_bot_dir = Vector2.ZERO
		world.req_interact("drop", int(target.id))
		return
	var best: Node2D = null
	var best_d := 500.0
	for o in world.objects.values():
		if o.interactable() and position.distance_to(o.position) < best_d:
			best_d = position.distance_to(o.position)
			best = o
	if best != null:
		_bot_dir = (best.position - position).normalized()
	else:
		_bot_dir = Vector2.RIGHT.rotated(randf() * TAU)
