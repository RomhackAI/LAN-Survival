extends Node2D
## The game world.
##
## The host (peer 1) runs the authoritative simulation: inventories, stats,
## gathering, crafting, building, enemies and the clock. Clients send requests
## (req_*) and render whatever the host broadcasts. Every peer mirrors the
## world registries (objects, buildings, drops, enemies, players) so the UI
## can predict prompts and placement previews without asking the host.

const TILE := 32
const MAP_SIZE := 128
const HOTBAR := 8
const INV_SIZE := 32
const CHEST_SIZE := 24
const INTERACT_RANGE := 52.0
const ATTACK_RANGE := 50.0
const BUILD_RANGE := 5 * TILE
const ATTACK_COOLDOWN := 0.45
const BUSH_REGROW_SECONDS := 90.0
const RESPAWN_SECONDS := 6.0
const MAX_ZOMBIES := 30
const WOLF_TARGET_DAY := 12
const WOLF_TARGET_NIGHT := 15
const BOAR_TARGET := 14

const LAYER_WORLD := 1
const LAYER_PLAYER := 2
const LAYER_ENEMY := 4
const LAYER_BUILDING := 8

const PlayerScene := preload("res://Scenes/Player.tscn")
const EnemyScene := preload("res://Scenes/Enemy.tscn")
const ObjectScene := preload("res://Scenes/WorldObject.tscn")
const BuildingScene := preload("res://Scenes/Building.tscn")
const DropScene := preload("res://Scenes/ItemDrop.tscn")

# Tileset atlas layout (see tools/gen_assets.py)
const SRC := 0
const ATLAS_DEEP := Vector2i(0, 0)        # 2 animated frames
const ATLAS_SHALLOW := Vector2i(2, 0)     # 2 animated frames
const ATLAS_SAND: Array = [Vector2i(4, 0), Vector2i(5, 0), Vector2i(6, 0)]
const ATLAS_GRASS: Array = [Vector2i(7, 0), Vector2i(8, 0), Vector2i(9, 0)]
const ATLAS_FOREST: Array = [Vector2i(10, 0), Vector2i(11, 0)]
const ATLAS_ROCK: Array = [Vector2i(12, 0), Vector2i(13, 0)]
const ATLAS_SNOW := Vector2i(14, 0)
const ATLAS_DIRT := Vector2i(15, 0)
const ATLAS_BRICK := Vector2i(0, 1)
const ATLAS_CAMP := Vector2i(1, 1)
const ATLAS_SAND_EDGE_ROW := 2           # column = neighbour mask
const ATLAS_GRASS_EDGE_ROW := 3

@onready var ground: TileMapLayer = $Ground
@onready var floors_node: Node2D = $Floors
@onready var fx_node: Node2D = $Fx
@onready var entities_node: Node2D = $Entities
@onready var objects_node: Node2D = $Entities/Objects
@onready var buildings_node: Node2D = $Entities/Buildings
@onready var drops_node: Node2D = $Entities/Drops
@onready var enemies_node: Node2D = $Entities/Enemies
@onready var players_node: Node2D = $Entities/Players
@onready var day_night: Node = $DayNight
@onready var hud: CanvasLayer = $UI/HUD
@onready var inventory_ui: Control = $UI/InventoryPanel
@onready var pause_menu: Control = $UI/PauseMenu

# ---- shared state (every peer) ------------------------------------------------
var server := false
var world_ready := false
var map_size := MAP_SIZE
var tiles := PackedByteArray()
var spawn_cell := Vector2i.ZERO
var gen_data: Dictionary = {}
var objects: Dictionary = {}        # id  -> WorldObject
var object_at: Dictionary = {}      # cell -> id (blocking objects only)
var buildings: Dictionary = {}      # id  -> Building
var building_at: Dictionary = {}    # cell -> id (solid buildings)
var floor_at: Dictionary = {}       # cell -> id
var drops: Dictionary = {}          # id  -> ItemDrop
var enemies: Dictionary = {}        # id  -> Enemy
var next_building_id := 1
var generated_building_max := 0
var next_enemy_id := 1
var next_drop_id := 1
var inventory := Inventory.new(INV_SIZE)   # local mirror of my inventory
var selected_slot := 0                      # my selected hotbar slot
var world3d: Node3D                         # 3D presentation layer (renders the hidden 2D world)

# ---- host-only state ---------------------------------------------------------
var inventories: Dictionary = {}    # peer -> Inventory
var selected: Dictionary = {}       # peer -> hotbar slot
var chest_items: Dictionary = {}    # building id -> Inventory (24 slots)
var chest_viewers: Dictionary = {}  # building id -> Array[peer]
var last_attack: Dictionary = {}    # peer -> msec
var dead_since: Dictionary = {}     # peer -> msec
var regrow: Array = []              # [{id, at}] bushes that regrow
var _stat_timer := 0.0
var _stat_sync := 0.0
var _spawn_timer := 0.0
var _enemy_sync := 0.0
var _test_timer := 2.0


## ------------------------------------------------------------------ lifecycle
func _ready() -> void:
	server = Network.is_server()
	day_night.server = server
	hud.world = self
	inventory_ui.world = self
	pause_menu.world = self
	hud.get_node("Root").theme = Settings.theme
	inventory_ui.theme = Settings.theme
	pause_menu.theme = Settings.theme
	# 3D presentation layer: renders the same simulation in real 3D while the
	# 2D canvas below is hidden (the 2D physics/logic keeps running).
	var w3d_script: GDScript = load("res://Scripts/world3d.gd")
	world3d = w3d_script.new()
	world3d.world = self
	add_child(world3d)
	ground.visible = false
	floors_node.visible = false
	entities_node.visible = false
	fx_node.visible = false
	Network.peer_left.connect(_on_peer_left)
	Network.players_changed.connect(_on_players_changed)
	if server:
		_setup_server()
	else:
		hud.show_loading("Connecting to host...")
		if Network.is_online() and multiplayer.multiplayer_peer.get_connection_status() == MultiplayerPeer.CONNECTION_CONNECTED:
			_on_connected()
		else:
			Network.connected_to_host.connect(_on_connected)
		var timeout := Timer.new()   # child of this node -> freed together with the world
		timeout.wait_time = 12.0
		timeout.one_shot = true
		timeout.timeout.connect(_on_handshake_timeout)
		add_child(timeout)
		timeout.start()


func _on_handshake_timeout() -> void:
	if not world_ready:
		Network.stop()
		Network.local_message("Host did not respond.")


func _exit_tree() -> void:
	if Network.peer_left.is_connected(_on_peer_left):
		Network.peer_left.disconnect(_on_peer_left)
	if Network.players_changed.is_connected(_on_players_changed):
		Network.players_changed.disconnect(_on_players_changed)


func _on_connected() -> void:
	request_world.rpc_id(1, Settings.player_name, Network.join_code)


## Host: generate the island and spawn the local player + wildlife.
func _setup_server() -> void:
	var gen := WorldGen.new()
	var t0 := Time.get_ticks_msec()
	gen_data = gen.generate(Network.world_seed, MAP_SIZE)
	_apply_generation(gen_data)
	print("[World] generated island in %d ms (%d objects, %d buildings)" % [Time.get_ticks_msec() - t0, objects.size(), buildings.size()])
	if Network.dedicated:
		# server-only process: nobody plays on this machine, everyone joins as a client
		inventory = Inventory.new(INV_SIZE)
	else:
		inventories[1] = Inventory.new(INV_SIZE)
		inventory = inventories[1]
		selected[1] = 0
		var me: Dictionary = Network.players[1]
		_spawn_player(1, me.name, me.color, _spawn_position(1))
		local_player().bot = Network.test_bot
	day_night.set_time(Network.start_hour, 1)
	world_ready = true
	var wolves := WOLF_TARGET_DAY if not day_night.is_night() else WOLF_TARGET_NIGHT
	for i in wolves:
		_spawn_enemy("wolf", 250.0, 1500.0)
	for i in BOAR_TARGET:
		_spawn_enemy("boar", 250.0, 1500.0)
	if Network.demo_mode and not Network.dedicated:
		_demo_setup()
	if not Network.dedicated:
		_commit_inventory(1)
	hud.hide_loading()
	# public games register in the server browser; tell the host how to invite people
	Network.lobby_day = day_night.day
	Network.start_lobby()
	if Network.public_game:
		Network.local_message("Your game is PUBLIC: it is listed in the server browser. Address: %s" % Network.host_address())
	else:
		Network.local_message("Your game is PRIVATE. Room code: %s   Address: %s" % [Network.room_code if Network.room_code != "" else "(none)", Network.host_address()])


## Debug / screenshot helper (--demo): give the host a full kit and build a
## small hut next to the spawn camp through the normal spawn path.
func _demo_setup() -> void:
	for stack in [["wood", 40], ["stone", 20], ["iron", 10], ["wooden_axe", 1], ["stone_pickaxe", 1], ["bandage", 3],
		["berries", 5], ["cooked_meat", 2], ["waterskin_full", 1], ["torch", 5], ["wall", 10], ["door", 1], ["campfire", 1]]:
		inventory.add(stack[0], stack[1])
	var ox := spawn_cell.x + 3
	var oy := spawn_cell.y - 3
	for x in range(0, 5):
		for y in range(0, 4):
			var cell := Vector2i(ox + x, oy + y)
			var edge := x == 0 or y == 0 or x == 4 or y == 3
			var t := "floor"
			if edge:
				t = "door" if (x == 2 and y == 3) else "wall"
			if building_at.has(cell) or object_at.has(cell) or floor_at.has(cell):
				continue
			spawn_building.rpc(next_building_id, t, cell, float(Building.MAX_HP[t]), 1 if t == "campfire" else 0)
			next_building_id += 1
	spawn_building.rpc(next_building_id, "campfire", Vector2i(ox + 2, oy + 1), 50.0, 1)
	next_building_id += 1
	spawn_building.rpc(next_building_id, "torch", Vector2i(ox + 1, oy + 1), 20.0, 0)
	next_building_id += 1
	hud.refresh_inventory()


## Build tilemap + objects + generated buildings from generation data.
func _apply_generation(data: Dictionary) -> void:
	map_size = int(data.size)
	tiles = data.tiles
	spawn_cell = Vector2i(int(data.spawn_x), int(data.spawn_y))
	world3d.build_world(data)
	_build_ground()
	var n: int = data.obj_types.size()
	for i in n:
		_spawn_object(i, int(data.obj_types[i]), Vector2i(int(data.obj_cells[i * 2]), int(data.obj_cells[i * 2 + 1])), int(data.obj_hp[i]), int(data.obj_state[i]))
	for b in WorldGen.unpack_buildings(data.buildings):
		var id := next_building_id
		next_building_id += 1
		_spawn_building(id, b.type, b.cell, int(b.hp), int(b.state))
		if b.type == "chest":
			var inv := Inventory.new(CHEST_SIZE)
			for stack in b.items:
				inv.add(str(stack[0]), int(stack[1]))
			chest_items[id] = inv
	generated_building_max = next_building_id - 1


## ------------------------------------------------------------------ main loop
func _physics_process(delta: float) -> void:
	if not world_ready:
		return
	_update_ghost()
	if server:
		_server_tick(delta)
	elif Network.test_bot:
		_test_timer -= delta
		if _test_timer <= 0.0:
			_test_timer = 3.0
			_test_report()


func _server_tick(delta: float) -> void:
	# --- survival stats, death & respawn (checked once per second) ---------
	_stat_timer += delta
	if _stat_timer >= 1.0:
		var dt := _stat_timer
		_stat_timer = 0.0
		Network.lobby_day = day_night.day
		_tick_stats(dt)
		_stat_sync += dt
		if _stat_sync >= 0.4:
			_stat_sync = 0.0
			for peer in Network.players:
				_send_stats(peer)
		_tick_regrow()
		_tick_chest_viewers()
	# --- enemy population ---------------------------------------------------
	_spawn_timer -= delta
	if _spawn_timer <= 0.0:
		_spawn_timer = 5.0
		_tick_spawns()
	# --- enemy state broadcast (15 Hz) --------------------------------------
	_enemy_sync -= delta
	if _enemy_sync <= 0.0:
		_enemy_sync = 1.0 / 15.0
		_sync_enemies()
	if Network.test_bot:
		_test_timer -= delta
		if _test_timer <= 0.0:
			_test_timer = 3.0
			_test_report()


## Headless LAN test: print a one-line state summary so tools/lan_test.sh can
## verify both peers agree (players, objects, enemies, time, my inventory).
func _test_report() -> void:
	var me := local_player()
	var inv_text: Array[String] = []
	for item in ["wood", "stone", "leaves", "berries", "raw_meat", "wooden_axe"]:
		var n := inventory.count_item(item)
		if n > 0:
			inv_text.append("%s:%d" % [item, n])
	var others: Array[String] = []
	for p in players_node.get_children():
		if p != me:
			others.append("%s@(%d,%d)" % [p.player_name, p.position.x, p.position.y])
	print("[TEST] %s peer=%d players=%d objects=%d buildings=%d drops=%d enemies=%d time=%s day=%d pos=(%d,%d) inv=[%s] others=[%s]" % [
		"HOST" if server else "CLIENT", multiplayer.get_unique_id(), Network.players.size(), objects.size(), buildings.size(),
		drops.size(), enemies.size(), day_night.clock_text(), day_night.day,
		me.position.x if me != null else -1, me.position.y if me != null else -1, ", ".join(inv_text), ", ".join(others)])


func _tick_stats(dt: float) -> void:
	var now := Time.get_ticks_msec()
	for peer in Network.players.keys():
		var p := _get_player(peer)
		if p == null:
			continue
		if p.dead:
			if now - int(dead_since.get(peer, now)) >= int(RESPAWN_SECONDS * 1000.0):
				_respawn(peer)
			continue
		p.hunger = maxf(0.0, p.hunger - 100.0 / 720.0 * dt)   # full -> empty in 12 minutes
		p.thirst = maxf(0.0, p.thirst - 100.0 / 540.0 * dt)   # full -> empty in 9 minutes
		if p.hunger <= 0.0 or p.thirst <= 0.0:
			p.hp -= 2.0 * dt
		elif p.hunger > 60.0 and p.thirst > 60.0 and p.hp < p.max_hp:
			p.hp = minf(p.max_hp, p.hp + 0.6 * dt)
		if p.hp <= 0.0:
			_kill_player(peer)


func _tick_regrow() -> void:
	var now := Time.get_ticks_msec()
	var keep: Array = []
	for entry in regrow:
		if now - int(entry.at) >= int(BUSH_REGROW_SECONDS * 1000.):
			if objects.has(entry.id):
				objects[entry.id].state = 1
				object_state.rpc(entry.id, 1)
		else:
			keep.append(entry)
	regrow = keep


func _tick_spawns() -> void:
	var night: bool = day_night.is_night()
	var counts := {"wolf": 0, "boar": 0, "zombie": 0}
	for e in enemies.values():
		counts[e.kind] = int(counts.get(e.kind, 0)) + 1
	var wolf_target := WOLF_TARGET_NIGHT if night else WOLF_TARGET_DAY
	while int(counts.wolf) < wolf_target and _spawn_enemy("wolf", 380.0, 1400.0):
		counts.wolf = int(counts.wolf) + 1
	while int(counts.boar) < BOAR_TARGET and _spawn_enemy("boar", 380.0, 1400.0):
		counts.boar = int(counts.boar) + 1
	if night:
		var target := mini(MAX_ZOMBIES, 3 + 3 * day_night.day)
		var guard := 0
		while int(counts.zombie) < target and guard < 6 and _spawn_enemy("zombie", 420.0, 1300.0):
			counts.zombie = int(counts.zombie) + 1
			guard += 1


func _sync_enemies() -> void:
	var ids := PackedInt32Array()
	var positions := PackedVector2Array()
	var flags := PackedByteArray()
	var hps := PackedInt32Array()
	for id in enemies:
		var e: Node2D = enemies[id]
		ids.append(id)
		positions.append(e.position)
		flags.append(e.net_flags())
		hps.append(ceili(e.hp))
	sync_enemies.rpc(ids, positions, flags, hps)


## ------------------------------------------------------------------ world data
func _build_tileset() -> TileSet:
	var ts := TileSet.new()
	ts.tile_size = Vector2i(TILE, TILE)
	ts.add_physics_layer()
	ts.set_physics_layer_collision_layer(0, LAYER_WORLD)
	ts.set_physics_layer_collision_mask(0, 0)
	var src := TileSetAtlasSource.new()
	src.texture = load("res://Assets/Environment/tileset.png")
	src.texture_region_size = Vector2i(TILE, TILE)
	ts.add_source(src, SRC)   # must be inside the TileSet before physics/animation setup
	var full := PackedVector2Array([Vector2(-16, -16), Vector2(16, -16), Vector2(16, 16), Vector2(-16, 16)])
	for water in [ATLAS_DEEP, ATLAS_SHALLOW]:
		src.create_tile(water)                       # second frame is the next atlas cell
		src.set_tile_animation_frames_count(water, 2)
		src.set_tile_animation_columns(water, 0)
		src.set_tile_animation_speed(water, 1.0)
		src.set_tile_animation_frame_duration(water, 0, 0.55)
		src.set_tile_animation_frame_duration(water, 1, 0.55)
		var td := src.get_tile_data(water, 0)
		td.add_collision_polygon(0)
		td.set_collision_polygon_points(0, 0, full)
	var plain: Array = [ATLAS_SNOW, ATLAS_DIRT, ATLAS_BRICK, ATLAS_CAMP]
	plain.append_array(ATLAS_SAND)
	plain.append_array(ATLAS_GRASS)
	plain.append_array(ATLAS_FOREST)
	plain.append_array(ATLAS_ROCK)
	for c in plain:
		src.create_tile(c)
	for m in 16:
		src.create_tile(Vector2i(m, ATLAS_SAND_EDGE_ROW))
		src.create_tile(Vector2i(m, ATLAS_GRASS_EDGE_ROW))
	return ts


func _build_ground() -> void:
	ground.tile_set = _build_tileset()
	for y in map_size:
		for x in map_size:
			ground.set_cell(Vector2i(x, y), SRC, _atlas_for(x, y))
	ground.update_internals()


## Neighbour mask: N=1, E=2, S=4, W=8. `predicate` is "water" or "sand".
func _edge_mask(x: int, y: int, what: String) -> int:
	var m := 0
	for d in [[0, -1, 1], [1, 0, 2], [0, 1, 4], [-1, 0, 8]]:
		var nx: int = x + d[0]
		var ny: int = y + d[1]
		var t := WorldGen.T_DEEP if not _in_map(nx, ny) else tiles[ny * map_size + nx]
		var hit := WorldGen.is_water(t) if what == "water" else t == WorldGen.T_SAND
		if hit:
			m |= d[2]
	return m


func _atlas_for(x: int, y: int) -> Vector2i:
	var t := tiles[y * map_size + x]
	var v := (x * 7 + y * 13) % 3
	match t:
		WorldGen.T_DEEP:
			return ATLAS_DEEP
		WorldGen.T_SHALLOW:
			return ATLAS_SHALLOW
		WorldGen.T_SAND:
			var m := _edge_mask(x, y, "water")
			return Vector2i(m, ATLAS_SAND_EDGE_ROW) if m != 0 else ATLAS_SAND[v]
		WorldGen.T_GRASS:
			var m := _edge_mask(x, y, "sand")
			return Vector2i(m, ATLAS_GRASS_EDGE_ROW) if m != 0 else ATLAS_GRASS[v]
		WorldGen.T_FOREST:
			return ATLAS_FOREST[(x * 5 + y * 3) % 2]
		WorldGen.T_ROCK:
			return ATLAS_ROCK[(x * 11 + y * 7) % 2]
		WorldGen.T_SNOW:
			return ATLAS_SNOW
		WorldGen.T_DIRT:
			return ATLAS_DIRT
		WorldGen.T_BRICK:
			return ATLAS_BRICK
		WorldGen.T_CAMP:
			return ATLAS_CAMP
	return ATLAS_GRASS[0]


func _in_map(x: int, y: int) -> bool:
	return x >= 0 and y >= 0 and x < map_size and y < map_size


func tile_at_cell(c: Vector2i) -> int:
	return tiles[c.y * map_size + c.x] if _in_map(c.x, c.y) else WorldGen.T_DEEP


func tile_at_pos(pos: Vector2) -> int:
	return tile_at_cell(cell_of(pos))


func cell_of(pos: Vector2) -> Vector2i:
	return Vector2i(int(floor(pos.x / TILE)), int(floor(pos.y / TILE)))


func cell_center(c: Vector2i) -> Vector2:
	return Vector2(c) * TILE + Vector2(16, 16)


## Buildings are anchored at the bottom-centre of their cell (for y-sorting).
func building_pos(c: Vector2i) -> Vector2:
	return Vector2(c.x * TILE + 16, (c.y + 1) * TILE)


func _near_water(pos: Vector2, radius: float) -> bool:
	for i in 8:
		if tile_at_pos(pos + Vector2.RIGHT.rotated(TAU * i / 8.0) * radius) == WorldGen.T_SHALLOW:
			return true
	return false


## ------------------------------------------------------------------ players
func local_player() -> Node2D:
	return players_node.get_node_or_null(str(multiplayer.get_unique_id()))


func _get_player(peer: int) -> Node2D:
	return players_node.get_node_or_null(str(peer))


func alive_players() -> Array:
	var out := []
	for p in players_node.get_children():
		if not p.dead:
			out.append(p)
	return out


func nearest_player(pos: Vector2, max_dist: float) -> Node2D:
	var best: Node2D = null
	var best_d := max_dist
	for p in players_node.get_children():
		if p.dead:
			continue
		var d: float = p.position.distance_to(pos)
		if d <= best_d:
			best_d = d
			best = p
	return best


func _spawn_position(peer: int) -> Vector2:
	var offsets: Array = [Vector2(0, -10), Vector2(-22, 8), Vector2(22, 8), Vector2(-44, -12), Vector2(44, -12), Vector2(-22, -30), Vector2(22, -30), Vector2(0, 26)]
	var base := cell_center(spawn_cell) + Vector2(0, 6)
	return base + offsets[peer % offsets.size()]


func _spawn_player(peer: int, pname: String, color: int, pos: Vector2) -> Node2D:
	var existing := players_node.get_node_or_null(str(peer))
	if existing != null:
		return existing
	var p := PlayerScene.instantiate()
	p.name = str(peer)
	p.peer_id = peer
	p.player_name = pname
	p.color = color
	p.world = self
	p.position = pos
	players_node.add_child(p)
	world3d.add_player(p)
	return p


func _despawn_player(peer: int) -> void:
	var p := _get_player(peer)
	if p != null:
		world3d.remove_player(p)
		p.queue_free()
	# close any chests this player was viewing
	if server:
		for id in chest_viewers.keys():
			chest_viewers[id].erase(peer)
			if chest_viewers[id].is_empty():
				building_state.rpc(id, 0)
	inventories.erase(peer)
	selected.erase(peer)
	last_attack.erase(peer)
	dead_since.erase(peer)
	if not server:
		return
	_on_players_changed()


@rpc("authority", "call_local", "reliable")
func player_joined(peer: int, pname: String, color: int, pos: Vector2) -> void:
	_spawn_player(peer, pname, color, pos)
	_on_players_changed()


@rpc("authority", "call_local", "reliable")
func player_left(peer: int) -> void:
	_despawn_player(peer)
	_on_players_changed()


func _on_peer_left(peer: int) -> void:
	if not server:
		return
	var p := _get_player(peer)
	var pname: String = p.player_name if p != null else "Player %d" % peer
	_despawn_player(peer)
	player_left.rpc(peer)
	Network.send_system("%s left the game" % pname)


func _display_name(peer: int) -> String:
	return str(Network.players.get(peer, {}).get("name", "Player %d" % peer))


func _on_players_changed() -> void:
	hud.update_players()


## Position / animation state of a player. Sent by the owning peer to everyone.
@rpc("any_peer", "call_remote", "unreliable_ordered")
func player_state(pos: Vector2, flags: int) -> void:
	var peer := multiplayer.get_remote_sender_id()
	if peer == 0:
		peer = 1
	var p := _get_player(peer)
	if p != null and not p.is_local:
		p.apply_state(pos, flags)


@rpc("authority", "call_local", "reliable")
func player_held(peer: int, item_id: String) -> void:
	var p := _get_player(peer)
	if p != null:
		p.set_held(item_id)


@rpc("authority", "call_local", "unreliable_ordered")
func player_stats(peer: int, hp: float, hunger: float, thirst: float, dead: bool) -> void:
	var p := _get_player(peer)
	if p == null:
		return
	p.hp = hp
	p.hunger = hunger
	p.thirst = thirst
	p.dead = dead
	p.refresh_bars()
	if p.is_local:
		hud.update_stats(p)
		# On the host `dead` is already set before this broadcast runs, so do not
		# rely on an edge detection here - just mirror the state.
		if dead:
			if not hud.death_screen.visible:
				hud.show_death()
		else:
			hud.hide_death()


@rpc("authority", "call_local", "reliable")
func player_respawned(peer: int, pos: Vector2) -> void:
	var p := _get_player(peer)
	if p == null:
		return
	p.position = pos
	p.net_pos = pos
	if p.is_local:
		p.reset_camera()


func _send_stats(peer: int) -> void:
	var p := _get_player(peer)
	if p == null:
		return
	player_stats.rpc(peer, p.hp, p.hunger, p.thirst, p.dead)


func _kill_player(peer: int) -> void:
	var p := _get_player(peer)
	if p == null or p.dead:
		return
	p.dead = true
	p.hp = 0.0
	dead_since[peer] = Time.get_ticks_msec()
	fx.rpc("death", p.position)
	Network.send_system("%s died" % _display_name(peer))
	_send_stats(peer)


func _respawn(peer: int) -> void:
	var p := _get_player(peer)
	if p == null:
		return
	p.hp = 50.0
	p.hunger = 60.0
	p.thirst = 60.0
	p.dead = false
	dead_since.erase(peer)
	player_respawned.rpc(peer, _spawn_position(peer))
	_send_stats(peer)


## Called by enemies (host only).
func damage_player(peer: int, amount: float) -> void:
	if not server:
		return
	var p := _get_player(peer)
	if p == null or p.dead:
		return
	p.hp -= amount
	fx.rpc("hurt", p.position)
	if p.hp <= 0.0:
		_kill_player(peer)
	else:
		_send_stats(peer)


## ------------------------------------------------------------------ handshake
@rpc("any_peer", "call_remote", "reliable")
func request_world(player_name: String, code: String = "") -> void:
	if not server:
		return
	var peer := multiplayer.get_remote_sender_id()
	if peer <= 1 or _get_player(peer) != null:
		return
	if Network.room_code != "" and code.strip_edges().to_upper() != Network.room_code:
		_reject(peer, "Wrong room code.")
		return
	if Network.players.size() >= Network.MAX_PLAYERS:
		_reject(peer, "That server is full (%d players)." % Network.MAX_PLAYERS)
		return
	var pname := Network.clean_name(player_name)
	var color := Network.assign_color()
	Network.players[peer] = {"name": pname, "color": color}
	Network.push_players()
	inventories[peer] = Inventory.new(INV_SIZE)
	selected[peer] = 0
	var pos := _spawn_position(peer)
	_spawn_player(peer, pname, color, pos)
	receive_world.rpc_id(peer, _serialize_world())
	player_joined.rpc(peer, pname, color, pos)
	Network.send_system("%s joined the game" % pname)
	print("[World] player %d (%s) joined" % [peer, pname])


func _serialize_world() -> Dictionary:
	var blds := []
	for id in buildings:
		if id > generated_building_max:
			var b: Node2D = buildings[id]
			blds.append([id, b.type, b.cell, b.hp, b.state])
	var chests := []
	for id in chest_items:
		if id > generated_building_max or not chest_items[id].is_empty():
			chests.append([id, chest_items[id].serialize()])
	var en := []
	for id in enemies:
		var e: Node2D = enemies[id]
		en.append([id, e.kind, e.position, e.hp])
	var dr := []
	for id in drops:
		var d: Node2D = drops[id]
		dr.append([id, d.item, d.count, d.position])
	var ps := {}
	for peer in Network.players:
		var p := _get_player(peer)
		if p != null:
			ps[peer] = [p.player_name, p.color, p.position, p.hp, p.hunger, p.thirst, p.dead]
	return {
		"gen": gen_data, "buildings": blds, "chests": chests, "enemies": en, "drops": dr,
		"players": ps, "time": day_night.time_hours, "day": day_night.day, "next_enemy": next_enemy_id,
		"next_building": next_building_id, "next_drop": next_drop_id,
	}


## Tell the client why, then drop it a moment later so the message is flushed.
var _rejected: Dictionary = {}

func _reject(peer: int, reason: String) -> void:
	if _rejected.has(peer):
		return
	_rejected[peer] = true
	join_rejected.rpc_id(peer, reason)
	get_tree().create_timer(0.6).timeout.connect(_kick.bind(peer))


func _kick(peer: int) -> void:
	_rejected.erase(peer)
	if multiplayer.multiplayer_peer != null and multiplayer.get_peers().has(peer):
		multiplayer.multiplayer_peer.disconnect_peer(peer, true)


## Host -> client that could not join (wrong room code / server full).
@rpc("authority", "call_remote", "reliable")
func join_rejected(reason: String) -> void:
	Network.reject_local(reason)


@rpc("authority", "call_remote", "reliable")
func receive_world(data: Dictionary) -> void:
	_apply_generation(data.gen)
	next_building_id = int(data.next_building)
	for c in data.chests:
		chest_items[int(c[0])] = Inventory.from_array(c[1], CHEST_SIZE)
	for b in data.buildings:
		_spawn_building(int(b[0]), str(b[1]), b[2], float(b[3]), int(b[4]))
	next_enemy_id = int(data.next_enemy)
	for e in data.enemies:
		_spawn_enemy_node(int(e[0]), str(e[1]), e[2], float(e[3]))
	next_drop_id = int(data.next_drop)
	for d in data.drops:
		_spawn_drop_node(int(d[0]), str(d[1]), int(d[2]), d[3])
	day_night.set_time(float(data.time), int(data.day))
	for peer in data.players:
		var p: Array = data.players[peer]
		var node := _spawn_player(peer, p[0], int(p[1]), p[2])
		node.hp = p[3]
		node.hunger = p[4]
		node.thirst = p[5]
		node.dead = p[6]
		node.net_pos = p[2]
	world_ready = true
	hud.hide_loading()
	_on_players_changed()
	hud.refresh_inventory()
	var me := local_player()
	if me != null:
		me.bot = Network.test_bot
		hud.update_stats(me)
	print("[World] world received: %d objects, %d buildings, %d enemies" % [objects.size(), buildings.size(), enemies.size()])


## ------------------------------------------------------------------ objects
func _spawn_object(id: int, type: int, cell: Vector2i, hp: int, state: int) -> void:
	if objects.has(id):
		return
	var o := ObjectScene.instantiate()
	o.name = str(id)
	o.id = id
	o.type = type
	o.cell = cell
	o.hp = hp
	o.state = state
	o.position = cell_center(cell) + Vector2(0, 10)
	objects_node.add_child(o)
	objects[id] = o
	if o.blocking:
		object_at[cell] = id
	world3d.add_object(o)


func _remove_object(id: int) -> void:
	if not objects.has(id):
		return
	var o: Node2D = objects[id]
	if o.blocking and object_at.get(o.cell, -1) == id:
		object_at.erase(o.cell)
	objects.erase(id)
	world3d.remove_object(id)
	o.queue_free()


@rpc("authority", "call_local", "reliable")
func object_hit(id: int, hp: int) -> void:
	if objects.has(id):
		objects[id].on_hit(hp)
		world3d.shake_object(id)


@rpc("authority", "call_local", "reliable")
func object_state(id: int, state: int) -> void:
	if objects.has(id):
		objects[id].set_state(state)
		world3d.set_object_state(id, state)


@rpc("authority", "call_local", "reliable")
func object_removed(id: int) -> void:
	_remove_object(id)


## ------------------------------------------------------------------ buildings
func _spawn_building(id: int, type: String, cell: Vector2i, hp: float, state: int) -> void:
	if buildings.has(id):
		return
	var b := BuildingScene.instantiate()
	b.name = str(id)
	b.id = id
	b.type = type
	b.cell = cell
	b.hp = hp
	b.state = state
	b.world = self
	buildings[id] = b
	if type == "floor":
		floor_at[cell] = id
		b.position = cell_center(cell)
		floors_node.add_child(b)
	else:
		building_at[cell] = id
		b.position = building_pos(cell)
		buildings_node.add_child(b)
	world3d.add_building(b)


func _remove_building(id: int) -> void:
	if not buildings.has(id):
		return
	var b: Node2D = buildings[id]
	if b.type == "floor":
		if floor_at.get(b.cell, -1) == id:
			floor_at.erase(b.cell)
	else:
		if building_at.get(b.cell, -1) == id:
			building_at.erase(b.cell)
	buildings.erase(id)
	chest_items.erase(id)
	chest_viewers.erase(id)
	world3d.remove_building(b)
	b.queue_free()


@rpc("authority", "call_local", "reliable")
func spawn_building(id: int, type: String, cell: Vector2i, hp: float, state: int) -> void:
	_spawn_building(id, type, cell, hp, state)


@rpc("authority", "call_local", "reliable")
func building_hp(id: int, hp: float) -> void:
	if buildings.has(id):
		buildings[id].take_damage_visual(hp)
		world3d.flash_building(buildings[id])


@rpc("authority", "call_local", "reliable")
func building_state(id: int, state: int) -> void:
	if buildings.has(id):
		buildings[id].set_state(state)
		world3d.set_building_state(buildings[id], state)


@rpc("authority", "call_local", "reliable")
func remove_building(id: int) -> void:
	_remove_building(id)


## Host: damage a building (zombies / players demolishing).
func damage_building(id: int, amount: float) -> void:
	if not server or not buildings.has(id):
		return
	var b: Node2D = buildings[id]
	b.hp -= amount
	if b.hp <= 0.0:
		fx.rpc("break", b.position)
		remove_building.rpc(id)
	else:
		building_hp.rpc(id, b.hp)


## ------------------------------------------------------------------ drops
func _spawn_drop_node(id: int, item: String, count: int, pos: Vector2) -> void:
	if drops.has(id):
		return
	var d := DropScene.instantiate()
	d.name = str(id)
	d.id = id
	d.item = item
	d.count = count
	d.position = pos
	drops_node.add_child(d)
	drops[id] = d
	world3d.add_drop(d)


## Host: put items on the ground for everyone to see.
func server_drop(item: String, count: int, pos: Vector2) -> void:
	spawn_drop.rpc(next_drop_id, item, count, pos + Vector2(randf_range(-6, 6), randf_range(-6, 6)))
	next_drop_id += 1


@rpc("authority", "call_local", "reliable")
func spawn_drop(id: int, item: String, count: int, pos: Vector2) -> void:
	_spawn_drop_node(id, item, count, pos)


@rpc("authority", "call_local", "reliable")
func remove_drop(id: int) -> void:
	if drops.has(id):
		world3d.remove_drop(drops[id])
		drops[id].queue_free()
		drops.erase(id)


## ------------------------------------------------------------------ enemies
func _spawn_enemy(kind: String, min_dist: float, max_dist: float) -> bool:
	var pos := _find_spawn_pos(min_dist, max_dist)
	if pos == Vector2.INF:
		return false
	enemy_spawned.rpc(next_enemy_id, kind, pos)
	next_enemy_id += 1
	return true


func _find_spawn_pos(min_dist: float, max_dist: float) -> Vector2:
	for attempt in 40:
		var cell := Vector2i(randi_range(2, map_size - 3), randi_range(2, map_size - 3))
		var t := tile_at_cell(cell)
		if t != WorldGen.T_GRASS and t != WorldGen.T_FOREST and t != WorldGen.T_SAND:
			continue
		if object_at.has(cell) or building_at.has(cell):
			continue
		var pos := cell_center(cell)
		var nearest := INF
		for p in players_node.get_children():
			nearest = minf(nearest, p.position.distance_to(pos))
		# with nobody online (fresh dedicated server) any land spot is fine
		if nearest == INF or (nearest >= min_dist and nearest <= max_dist):
			return pos
	return Vector2.INF


func _spawn_enemy_node(id: int, kind: String, pos: Vector2, hp: float) -> void:
	if enemies.has(id):
		return
	var e := EnemyScene.instantiate()
	e.name = str(id)
	e.id = id
	e.kind = kind
	e.hp = hp
	e.position = pos
	e.net_pos = pos
	e.world = self
	enemies_node.add_child(e)
	enemies[id] = e
	world3d.add_enemy(e)


@rpc("authority", "call_local", "reliable")
func enemy_spawned(id: int, kind: String, pos: Vector2) -> void:
	_spawn_enemy_node(id, kind, pos, -1.0)


@rpc("authority", "call_local", "reliable")
func enemy_removed(id: int, _by_death: bool) -> void:
	# call_local: runs on the host AND every client -> never call .rpc() in here
	if not enemies.has(id):
		return
	var e: Node2D = enemies[id]
	enemies.erase(id)
	world3d.remove_enemy(e)
	e.queue_free()


@rpc("authority", "call_remote", "unreliable_ordered")
func sync_enemies(ids: PackedInt32Array, positions: PackedVector2Array, flags: PackedByteArray, hps: PackedInt32Array) -> void:
	for i in ids.size():
		var e = enemies.get(ids[i])
		if e != null:
			e.apply_state(positions[i], flags[i], float(hps[i]))


## Host: an enemy died.
func on_enemy_died(e: Node2D) -> void:
	if not server:
		return
	for drop in e.get_drops():
		server_drop(drop[0], drop[1], e.position)
	fx.rpc("enemy_die", e.position)
	enemy_removed.rpc(e.id, true)
	Network.send_system("%s was slain" % e.display_name())


## ------------------------------------------------------------------ inventory helpers (host)
func _held_item(peer: int) -> String:
	var inv: Inventory = inventories.get(peer)
	if inv == null:
		return ""
	return str(inv.get_slot(int(selected.get(peer, 0))).get("id", ""))


func _commit_inventory(peer: int) -> void:
	if peer == 1:
		hud.refresh_inventory()
	else:
		var inv: Inventory = inventories[peer]
		sync_inventory.rpc_id(peer, inv.serialize())
	_push_held(peer)


func _push_held(peer: int) -> void:
	var p := _get_player(peer)
	if p != null and p.held_item != _held_item(peer):
		player_held.rpc(peer, _held_item(peer))


@rpc("authority", "call_remote", "reliable")
func sync_inventory(slots: Array) -> void:
	inventory.deserialize(slots)
	hud.refresh_inventory()
	inventory_ui.refresh()


@rpc("authority", "call_remote", "reliable")
func notify(text: String, kind: String = "info") -> void:
	hud.notify(text, kind)


func _notify(peer: int, text: String, kind: String = "info") -> void:
	if peer == 1:
		hud.notify(text, kind)
	else:
		notify.rpc_id(peer, text, kind)


## Give items to a player; anything that does not fit drops on the ground.
func _give(peer: int, item: String, count: int, at: Vector2) -> void:
	var inv: Inventory = inventories[peer]
	var leftover := inv.add(item, count)
	if leftover > 0:
		server_drop(item, leftover, at)


@rpc("any_peer", "call_remote", "reliable")
func request_select(slot: int) -> void:
	if not server:
		return
	var peer := multiplayer.get_remote_sender_id()
	selected[peer] = clampi(slot, 0, HOTBAR - 1)
	_push_held(peer)


func req_select(slot: int) -> void:
	selected_slot = clampi(slot, 0, HOTBAR - 1)
	hud.refresh_inventory()
	if server:
		selected[1] = selected_slot
		_push_held(1)
	else:
		request_select.rpc_id(1, selected_slot)


@rpc("any_peer", "call_remote", "reliable")
func request_move(from: int, to: int) -> void:
	if not server:
		return
	_handle_move(multiplayer.get_remote_sender_id(), from, to)


func req_move(from: int, to: int) -> void:
	if server:
		_handle_move(1, from, to)
	else:
		request_move.rpc_id(1, from, to)


func _handle_move(peer: int, from: int, to: int) -> void:
	var inv: Inventory = inventories.get(peer)
	var p := _get_player(peer)
	if inv == null or p == null or from < 0 or from >= INV_SIZE:
		return
	if to == -1:  # drop the stack on the ground
		var s = inv.slots[from]
		if s == null:
			return
		server_drop(str(s.id), int(s.count), p.position + Vector2(randf_range(-14, 14), randf_range(6, 18)))
		inv.slots[from] = null
	else:
		inv.move_or_swap(from, to)
	_commit_inventory(peer)


func req_drop_one() -> void:
	var s = inventory.slots[selected_slot]
	if s == null:
		return
	var item := str(s.id)
	if server:
		_handle_drop(1, selected_slot, item)
	else:
		request_drop.rpc_id(1, selected_slot, item)


@rpc("any_peer", "call_remote", "reliable")
func request_drop(slot: int, item: String) -> void:
	if not server:
		return
	_handle_drop(multiplayer.get_remote_sender_id(), slot, item)


func _handle_drop(peer: int, slot: int, item: String) -> void:
	var inv: Inventory = inventories.get(peer)
	var p := _get_player(peer)
	if inv == null or p == null or p.dead:
		return
	if inv.get_slot(slot).get("id", "") != item:
		return
	if inv.remove_at(slot, 1) > 0:
		server_drop(item, 1, p.position + Vector2(randf_range(-14, 14), randf_range(6, 18)))
		_commit_inventory(peer)


@rpc("any_peer", "call_remote", "reliable")
func request_use(slot: int) -> void:
	if not server:
		return
	_handle_use(multiplayer.get_remote_sender_id(), slot)


func req_use(slot: int) -> void:
	if server:
		_handle_use(1, slot)
	else:
		request_use.rpc_id(1, slot)


func _handle_use(peer: int, slot: int) -> void:
	var inv: Inventory = inventories.get(peer)
	var p := _get_player(peer)
	if inv == null or p == null or p.dead or slot < 0 or slot >= INV_SIZE:
		return
	var s = inv.slots[slot]
	if s == null:
		return
	var it := Items.get_item(s.id)
	var pos: Vector2 = p.position
	if it.has("food"):
		if p.hunger >= 99.5 and not it.has("drink"):
			_notify(peer, "You are not hungry.", "warn")
			return
		p.hunger = minf(100.0, p.hunger + float(it.food.hunger))
		_consume(peer, inv, slot, it, pos)
		fx.rpc("eat", pos)
		_notify(peer, "Ate %s" % it.name)
	elif it.has("drink"):
		if p.thirst >= 99.5:
			_notify(peer, "You are not thirsty.", "warn")
			return
		p.thirst = minf(100.0, p.thirst + float(it.drink.thirst))
		_consume(peer, inv, slot, it, pos)
		fx.rpc("drink", pos)
		_notify(peer, "Drank %s" % it.name)
	elif it.has("heal"):
		if p.hp >= p.max_hp:
			_notify(peer, "Already at full health.", "warn")
			return
		p.hp = minf(p.max_hp, p.hp + float(it.heal))
		_consume(peer, inv, slot, it, pos)
		fx.rpc("heal", pos)
		_notify(peer, "Used %s" % it.name)
	else:
		_notify(peer, "%s cannot be used directly." % it.name, "warn")
		return
	_commit_inventory(peer)
	_send_stats(peer)


func _consume(peer: int, inv: Inventory, slot: int, it: Dictionary, pos: Vector2) -> void:
	inv.remove_at(slot, 1)
	if it.has("consume_to"):
		var leftover := inv.add(str(it.consume_to), 1)
		if leftover > 0:
			server_drop(str(it.consume_to), leftover, pos)


@rpc("any_peer", "call_remote", "reliable")
func request_craft(recipe_index: int) -> void:
	if not server:
		return
	_handle_craft(multiplayer.get_remote_sender_id(), recipe_index)


func req_craft(recipe_index: int) -> void:
	if server:
		_handle_craft(1, recipe_index)
	else:
		request_craft.rpc_id(1, recipe_index)


func _handle_craft(peer: int, recipe_index: int) -> void:
	var inv: Inventory = inventories.get(peer)
	var p := _get_player(peer)
	if inv == null or p == null or p.dead:
		return
	if recipe_index < 0 or recipe_index >= Items.recipes.size():
		return
	var recipe: Dictionary = Items.recipes[recipe_index]
	if not Crafting.can_craft(inv, recipe):
		_notify(peer, "Not enough materials.", "error")
		return
	if not Crafting.craft(inv, recipe):
		_notify(peer, "Inventory full.", "error")
		return
	fx.rpc("craft", p.position)
	_notify(peer, "Crafted %s" % Items.display_name(recipe.id), "good")
	_commit_inventory(peer)


## ------------------------------------------------------------------ interaction
## Nearest thing the local player can interact with (shared by host & clients).
func find_interactable() -> Dictionary:
	var p := local_player()
	if p == null or p.dead:
		return {}
	var best := {}
	var best_d := INTERACT_RANGE
	for id in objects:
		var o: Node2D = objects[id]
		if not o.interactable():
			continue
		var d: float = o.position.distance_to(p.position) - o.reach
		if d < best_d:
			best_d = d
			best = {"kind": "object", "id": id, "prompt": o.prompt_text()}
	for id in buildings:
		var b: Node2D = buildings[id]
		if not b.interactable():
			continue
		var d2: float = b.position.distance_to(p.position) - b.reach
		if d2 < best_d:
			best_d = d2
			best = {"kind": "building", "id": id, "prompt": b.prompt_text()}
	for id in drops:
		var dr: Node2D = drops[id]
		var d3: float = dr.position.distance_to(p.position)
		if d3 < best_d:
			best_d = d3
			best = {"kind": "drop", "id": id, "prompt": "Pick up %s" % Items.display_name(dr.item)}
	if best.is_empty() and _near_water(p.position, 40.0):
		var has_skin := inventory.count_item("waterskin") > 0
		best = {"kind": "water", "id": 0, "prompt": "Fill Waterskin" if has_skin else "Drink Water"}
	return best


func req_interact(kind: String, id: int) -> void:
	if server:
		_handle_interact(1, kind, id)
	else:
		request_interact.rpc_id(1, kind, id)


@rpc("any_peer", "call_remote", "reliable")
func request_interact(kind: String, id: int) -> void:
	if not server:
		return
	_handle_interact(multiplayer.get_remote_sender_id(), kind, id)


func _handle_interact(peer: int, kind: String, id: int) -> void:
	var p := _get_player(peer)
	if p == null or p.dead:
		return
	match kind:
		"object":
			var o: Node2D = objects.get(id)
			if o != null and o.position.distance_to(p.position) <= INTERACT_RANGE + o.reach + 4.0:
				_gather(peer, p, o)
		"building":
			var b: Node2D = buildings.get(id)
			if b == null or b.position.distance_to(p.position) > INTERACT_RANGE + b.reach + 8.0:
				return
			match b.type:
				"chest":
					_open_chest(peer, id)
				"door":
					b.set_state(1 - b.state)
					building_state.rpc(id, b.state)
					fx.rpc("door", b.position)
				"campfire":
					_cook(peer, p, b)
		"drop":
			var d: Node2D = drops.get(id)
			if d != null and d.position.distance_to(p.position) <= INTERACT_RANGE + 8.0:
				var inv: Inventory = inventories[peer]
				var taken := inv.add(d.item, d.count)
				if taken < d.count:
					remove_drop.rpc(id)
					fx.rpc("pickup", d.position)
					_notify(peer, "+%d %s" % [d.count - taken, Items.display_name(d.item)])
					_commit_inventory(peer)
				else:
					_notify(peer, "Inventory full.", "error")
		"water":
			if not _near_water(p.position, 56.0):
				return
			var inv2: Inventory = inventories[peer]
			var slot := _find_item(inv2, "waterskin")
			if slot >= 0:
				inv2.remove_at(slot, 1)
				_give(peer, "waterskin_full", 1, p.position)
				fx.rpc("drink", p.position)
				_notify(peer, "Filled a waterskin.")
			else:
				p.thirst = minf(100.0, p.thirst + 30.0)
				fx.rpc("drink", p.position)
				_notify(peer, "You drink the fresh water. (+30 thirst)")
			_commit_inventory(peer)
			_send_stats(peer)


func _find_item(inv: Inventory, item: String) -> int:
	for i in inv.slots.size():
		var s = inv.slots[i]
		if s != null and s.id == item:
			return i
	return -1


func _gather(peer: int, p: Node2D, o: Node2D) -> void:
	var info: Dictionary = WorldGen.OBJ_INFO[o.type]
	var kind: String = info.get("kind", "")
	if kind.is_empty():
		return
	var inv: Inventory = inventories[peer]
	var held := _held_item(peer)
	var pos: Vector2 = o.position
	if kind == "berries":
		if o.state == 0:
			_notify(peer, "The bush is empty. It will regrow.", "warn")
			return
		o.state = 0
		object_state.rpc(o.id, 0)
		regrow.append({"id": o.id, "at": Time.get_ticks_msec()})
		var n := randi_range(2, 4)
		_give(peer, "berries", n, pos)
		fx.rpc("berries", pos)
		_notify(peer, "+%d Berries" % n)
		_commit_inventory(peer)
		return
	var power := Items.gather_power(held, kind)
	if kind == "iron" and power == 0:
		_notify(peer, "You need a pickaxe to mine iron.", "error")
		return
	var amount := ceili(power * 0.75) + (1 if randf() < 0.35 else 0)
	amount *= int(info.get("yield_mul", 1))
	if amount <= 0:
		amount = 1
	match kind:
		"wood":
			_give(peer, "wood", amount, pos)
			if randf() < 0.3:
				_give(peer, "leaves", 1, pos)
			fx.rpc("wood", pos)
			_notify(peer, "+%d Wood" % amount)
		"stone":
			_give(peer, "stone", amount, pos)
			fx.rpc("stone", pos)
			_notify(peer, "+%d Stone" % amount)
		"iron":
			_give(peer, "iron", amount, pos)
			fx.rpc("iron", pos)
			_notify(peer, "+%d Iron" % amount)
		"tent":
			_give(peer, "leaves", 2, pos)
			_give(peer, "wood", 1, pos)
			fx.rpc("leaves", pos)
			_notify(peer, "+2 Leaves, +1 Wood")
	o.hp -= maxi(power, 1)
	if o.hp <= 0:
		fx.rpc("break", pos)
		match kind:
			"wood":
				_give(peer, "wood", 2, pos)
			"stone":
				_give(peer, "stone", 2, pos)
			"iron":
				_give(peer, "iron", 1, pos)
		object_removed.rpc(o.id)
	else:
		object_hit.rpc(o.id, o.hp)
	_commit_inventory(peer)


func _cook(peer: int, p: Node2D, b: Node2D) -> void:
	var inv: Inventory = inventories[peer]
	var raw := inv.count_item("raw_meat")
	if raw <= 0:
		_notify(peer, "You need raw meat to cook.", "warn")
		return
	inv.remove_item("raw_meat", raw)
	var cooked := raw
	var leftover := inv.add("cooked_meat", cooked)
	if leftover > 0:
		server_drop("cooked_meat", leftover, p.position)
	fx.rpc("cook", b.position)
	_notify(peer, "Cooked %d meat" % cooked, "good")
	_commit_inventory(peer)


## ------------------------------------------------------------------ chests
func _open_chest(peer: int, id: int) -> void:
	if not chest_items.has(id):
		chest_items[id] = Inventory.new(CHEST_SIZE)
	if not chest_viewers.has(id):
		chest_viewers[id] = []
		building_state.rpc(id, 1)
	if not chest_viewers[id].has(peer):
		chest_viewers[id].append(peer)
	fx.rpc("chest", buildings[id].position)
	if peer == 1:
		inventory_ui.receive_chest(id, chest_items[id].serialize())
	else:
		receive_chest.rpc_id(peer, id, chest_items[id].serialize())


func _close_chest(peer: int, id: int) -> void:
	if not chest_viewers.has(id):
		return
	chest_viewers[id].erase(peer)
	if chest_viewers[id].is_empty():
		chest_viewers.erase(id)
		building_state.rpc(id, 0)


func _tick_chest_viewers() -> void:
	for peer in Network.players:
		var pl := _get_player(peer)
		if pl == null:
			continue
		for id in chest_viewers.keys().duplicate():
			if chest_viewers[id].has(peer):
				var b: Node2D = buildings.get(id)
				if b == null or b.position.distance_to(pl.position) > INTERACT_RANGE * 1.6:
					_close_chest(peer, id)
					if peer == 1:
						inventory_ui.close_chest()
					else:
						chest_closed.rpc_id(peer, id)


func _push_chest(id: int) -> void:
	if not chest_viewers.has(id):
		return
	var data: Array = chest_items[id].serialize()
	for v in chest_viewers[id]:
		if v == 1:
			inventory_ui.receive_chest(id, data)
		else:
			receive_chest.rpc_id(v, id, data)


@rpc("authority", "call_remote", "reliable")
func receive_chest(id: int, slots: Array) -> void:
	inventory_ui.receive_chest(id, slots)


@rpc("authority", "call_remote", "reliable")
func chest_closed(id: int) -> void:
	inventory_ui.close_chest(id)


func req_chest_open(id: int) -> void:
	if server:
		_open_chest(1, id)
	else:
		request_chest_open.rpc_id(1, id)


@rpc("any_peer", "call_remote", "reliable")
func request_chest_open(id: int) -> void:
	if not server:
		return
	var peer := multiplayer.get_remote_sender_id()
	var p := _get_player(peer)
	var b: Node2D = buildings.get(id)
	if p != null and b != null and b.type == "chest" and b.position.distance_to(p.position) <= INTERACT_RANGE + 16.0:
		_open_chest(peer, id)


func req_chest_close(id: int) -> void:
	if server:
		_close_chest(1, id)
	else:
		request_chest_close.rpc_id(1, id)


@rpc("any_peer", "call_remote", "reliable")
func request_chest_close(id: int) -> void:
	if server:
		_close_chest(multiplayer.get_remote_sender_id(), id)


## from_inv: true = inventory slot -> chest slot, false = chest -> inventory.
func req_chest_move(id: int, from_inv: bool, from_idx: int, to_idx: int) -> void:
	if server:
		_handle_chest_move(1, id, from_inv, from_idx, to_idx)
	else:
		request_chest_move.rpc_id(1, id, from_inv, from_idx, to_idx)


@rpc("any_peer", "call_remote", "reliable")
func request_chest_move(id: int, from_inv: bool, from_idx: int, to_idx: int) -> void:
	if server:
		_handle_chest_move(multiplayer.get_remote_sender_id(), id, from_inv, from_idx, to_idx)


func _handle_chest_move(peer: int, id: int, from_inv: bool, from_idx: int, to_idx: int) -> void:
	if not chest_items.has(id) or not chest_viewers.get(id, []).has(peer):
		return
	var chest: Inventory = chest_items[id]
	var inv: Inventory = inventories.get(peer)
	if inv == null:
		return
	if from_inv:
		if from_idx < 0 or from_idx >= INV_SIZE or to_idx < 0 or to_idx >= CHEST_SIZE:
			return
		Inventory.transfer(inv.slots, from_idx, chest.slots, to_idx)
	else:
		if from_idx < 0 or from_idx >= CHEST_SIZE or to_idx < 0 or to_idx >= INV_SIZE:
			return
		Inventory.transfer(chest.slots, from_idx, inv.slots, to_idx)
	_commit_inventory(peer)
	_push_chest(id)


## ------------------------------------------------------------------ attacking
func req_attack(aim: Vector2) -> void:
	if server:
		_handle_attack(1, aim)
	else:
		request_attack.rpc_id(1, aim)


@rpc("any_peer", "call_remote", "reliable")
func request_attack(aim: Vector2) -> void:
	if not server:
		return
	_handle_attack(multiplayer.get_remote_sender_id(), aim)


func _handle_attack(peer: int, aim: Vector2) -> void:
	var now := Time.get_ticks_msec()
	if now - int(last_attack.get(peer, -10000)) < int(ATTACK_COOLDOWN * 1000.0) - 40:
		return
	last_attack[peer] = now
	var p := _get_player(peer)
	if p == null or p.dead:
		return
	if aim.length() < 0.1:
		aim = Vector2.DOWN
	var dir := aim.normalized()
	var origin: Vector2 = p.position
	var item := _held_item(peer)
	var dmg := Items.damage_of(item)
	# 1) enemies in front of the player
	var best: Node2D = null
	var best_d := 1e9
	for e in enemies.values():
		var to: Vector2 = e.position - origin
		var d := to.length()
		if d <= ATTACK_RANGE + 14.0 and (d < 22.0 or to.normalized().dot(dir) > 0.3) and d < best_d:
			best_d = d
			best = e
	if best != null:
		best.take_hit(float(dmg), peer)
		fx.rpc("hit_flesh", best.position)
		return
	# 2) resource objects in front (so left-click also chops / mines)
	var obj := _find_in_cone(objects, origin, dir, INTERACT_RANGE, func(o: Node2D) -> bool: return o.interactable())
	if obj != null:
		_gather(peer, p, obj)
		return
	# 3) demolish buildings in front
	var b := _find_in_cone(buildings, origin, dir, ATTACK_RANGE, func(x: Node2D) -> bool: return x.type != "floor")
	if b != null:
		damage_building(b.id, float(dmg))
		fx.rpc("build_hit", b.position)
	else:
		fx.rpc("swing", origin)


func _find_in_cone(registry: Dictionary, origin: Vector2, dir: Vector2, max_dist: float, filter: Callable) -> Node2D:
	var best: Node2D = null
	var best_d := 1e9
	for node in registry.values():
		if not filter.call(node):
			continue
		var to: Vector2 = node.position - origin
		var d := to.length()
		if d <= max_dist + node.reach and (d < 26.0 or to.normalized().dot(dir) > 0.25) and d < best_d:
			best_d = d
			best = node
	return best


## ------------------------------------------------------------------ building
func req_place(type: String, cell: Vector2i) -> void:
	if server:
		_handle_place(1, type, cell)
	else:
		request_place.rpc_id(1, type, cell)


@rpc("any_peer", "call_remote", "reliable")
func request_place(type: String, cell: Vector2i) -> void:
	if not server:
		return
	_handle_place(multiplayer.get_remote_sender_id(), type, cell)


func _handle_place(peer: int, type: String, cell: Vector2i) -> void:
	var p := _get_player(peer)
	var inv: Inventory = inventories.get(peer)
	if p == null or inv == null or p.dead:
		return
	var item := _held_item(peer)
	if Items.get_item(item).get("place", "") != type:
		return
	if not can_place(type, cell, p.position):
		_notify(peer, "Cannot place there.", "error")
		return
	var slot := int(selected.get(peer, 0))
	inv.remove_at(slot, 1)
	var id := next_building_id
	next_building_id += 1
	var hp := float(Building.MAX_HP.get(type, 50))
	spawn_building.rpc(id, type, cell, hp, 1 if type == "campfire" else 0)
	if type == "chest":
		chest_items[id] = Inventory.new(CHEST_SIZE)
	fx.rpc("build", building_pos(cell))
	_commit_inventory(peer)


## Shared by host (authoritative) and clients (ghost preview colour).
func can_place(type: String, cell: Vector2i, from_pos: Vector2) -> bool:
	if not _in_map(cell.x, cell.y):
		return false
	if not WorldGen.is_buildable(tile_at_cell(cell)):
		return false
	if type == "floor":
		if floor_at.has(cell):
			return false
	else:
		if building_at.has(cell) or object_at.has(cell):
			return false
		if type != "campfire":
			for pl in players_node.get_children():
				if cell_of(pl.position) == cell:
					return false
			for e in enemies.values():
				if cell_of(e.position) == cell:
					return false
	var target := cell_center(cell) if type == "floor" else building_pos(cell) - Vector2(0, 16)
	return target.distance_to(from_pos) <= BUILD_RANGE


func _update_ghost() -> void:
	hud.set_build_hint("", true)
	var p := local_player()
	if p == null or not world_ready or p.dead:
		world3d.update_ghost("", Vector2i.ZERO, false)
		return
	var s = inventory.slots[selected_slot] if selected_slot < inventory.slots.size() else null
	var type := str(Items.get_item(str(s.id)).get("place", "")) if s != null else ""
	if type.is_empty() or inventory_ui.visible or pause_menu.visible:
		world3d.update_ghost("", Vector2i.ZERO, false)
		return
	var cell := cell_of(mouse_ground_pos())
	var ok := can_place(type, cell, p.position)
	world3d.update_ghost(type, cell, ok)
	hud.set_build_hint(type, ok)


## Position of the mouse cursor in game (2D) coordinates, via the 3D camera
## ray hitting the terrain. Falls back to the 2D canvas when headless.
func mouse_ground_pos() -> Vector2:
	if world3d != null and is_instance_valid(world3d):
		return world3d.mouse_ground_pos()
	return get_global_mouse_position()


## ------------------------------------------------------------------ fx
@rpc("authority", "call_local", "reliable")
func fx(kind: String, pos: Vector2) -> void:
	_play_fx(kind, pos)


func _burst(pos: Vector2, color: Color, count: int, speed := 90.0) -> void:
	world3d.burst(pos, color, count, speed)


func _play_fx(kind: String, pos: Vector2) -> void:
	match kind:
		"wood":
			_burst(pos, Color(0.45, 0.3, 0.16), 8)
			Sfx.play_at("chop", pos)
		"stone":
			_burst(pos, Color(0.6, 0.62, 0.66), 8)
			Sfx.play_at("mine", pos)
		"iron":
			_burst(pos, Color(0.85, 0.45, 0.25), 10)
			Sfx.play_at("mine", pos)
		"leaves":
			_burst(pos, Color(0.3, 0.6, 0.3), 10, 70)
			Sfx.play_at("swing", pos, -6.0)
		"berries":
			_burst(pos, Color(0.85, 0.2, 0.35), 6, 60)
			Sfx.play_at("pickup", pos)
		"break":
			_burst(pos, Color(0.4, 0.3, 0.2), 16, 120)
			Sfx.play_at("hit", pos)
		"hit_flesh":
			_burst(pos, Color(0.7, 0.1, 0.1), 10)
			Sfx.play_at("hit", pos)
		"hurt":
			_burst(pos, Color(0.8, 0.1, 0.1), 8)
			Sfx.play_at("hurt", pos)
			if local_player() != null and pos.distance_to(local_player().position) < 8.0:
				hud.flash_damage()
		"death":
			_burst(pos, Color(0.8, 0.1, 0.1), 22, 130)
			Sfx.play_at("death", pos)
		"enemy_die":
			_burst(pos, Color(0.35, 0.35, 0.35), 18, 110)
			Sfx.play_at("death", pos, -6.0)
		"eat":
			Sfx.play("eat")
		"drink":
			Sfx.play("drink")
		"heal":
			_burst(pos, Color(0.4, 1.0, 0.5), 10, 50)
			Sfx.play("levelup", -8.0)
		"craft":
			Sfx.play_at("craft", pos)
		"build":
			_burst(pos, Color(0.5, 0.35, 0.2), 8, 70)
			Sfx.play_at("place", pos)
		"build_hit":
			Sfx.play_at("build_hit", pos)
		"door":
			Sfx.play_at("door", pos)
		"chest":
			Sfx.play_at("chest", pos)
		"cook":
			Sfx.play_at("cook", pos)
		"pickup":
			Sfx.play_at("pickup", pos)
		"swing":
			Sfx.play_at("swing", pos, -4.0)
		"zombie":
			Sfx.play_at("zombie", pos)
		"wolf":
			Sfx.play_at("wolf", pos)
		"boar":
			Sfx.play_at("boar", pos)
		"burn":
			_burst(pos, Color(1.0, 0.6, 0.2), 6, 50)


## ------------------------------------------------------------------ time
@rpc("authority", "call_local", "reliable")
func sync_time(hours: float, day: int) -> void:
	day_night.apply_sync(hours, day)
