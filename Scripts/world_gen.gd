class_name WorldGen
extends RefCounted
## Deterministic procedural island generator.
##
## Only the host runs this. The result (tile bytes + object/building lists) is
## sent to every joining client, so all peers share exactly the same island
## regardless of platform or float differences.
##
##    var gen := WorldGen.new()
##    var data := gen.generate(seed, 128)

# ---- tile types ------------------------------------------------------------
const T_DEEP := 0
const T_SHALLOW := 1
const T_SAND := 2
const T_GRASS := 3
const T_FOREST := 4
const T_ROCK := 5
const T_SNOW := 6
const T_DIRT := 7
const T_BRICK := 8
const T_CAMP := 9

const WATER_TILES := [T_DEEP, T_SHALLOW]

# ---- object types ----------------------------------------------------------
const O_TREE := 0
const O_TREE2 := 1
const O_PINE := 2
const O_ROCK := 3
const O_ROCK2 := 4
const O_IRON := 5
const O_BOULDER := 6
const O_BUSH := 7
const O_TUFT := 10
const O_FLOWER := 11
const O_STONE := 12
const O_SHELL := 13
const O_MUSHROOM := 14
const O_DRIFT := 15
const O_REED := 16
const O_TENT := 20
const O_RUIN_WALL := 21
const O_RUIN_WALL2 := 22

## kind: resource gathered with E / attack. block: collision radius (0 = walk over).
## rect: rectangular collision (walls). yield_mul: extra items per hit.
const OBJ_INFO := {
	O_TREE: {"name": "Tree", "tex": "tree_oak", "kind": "wood", "hp": 5, "block": 7, "prompt": "Chop Tree"},
	O_TREE2: {"name": "Tree", "tex": "tree_oak2", "kind": "wood", "hp": 5, "block": 7, "prompt": "Chop Tree"},
	O_PINE: {"name": "Pine", "tex": "tree_pine", "kind": "wood", "hp": 5, "block": 6, "prompt": "Chop Pine"},
	O_ROCK: {"name": "Rock", "tex": "rock", "kind": "stone", "hp": 6, "block": 11, "prompt": "Mine Rock"},
	O_ROCK2: {"name": "Rock", "tex": "rock2", "kind": "stone", "hp": 6, "block": 11, "prompt": "Mine Rock"},
	O_IRON: {"name": "Iron Deposit", "tex": "iron", "kind": "iron", "hp": 10, "block": 11, "prompt": "Mine Iron"},
	O_BOULDER: {"name": "Boulder", "tex": "boulder", "kind": "stone", "hp": 14, "block": 16, "prompt": "Mine Boulder", "yield_mul": 2},
	O_BUSH: {"name": "Berry Bush", "tex": "bush_berries", "kind": "berries", "hp": 1, "block": 0, "prompt": "Pick Berries"},
	O_TENT: {"name": "Old Tent", "tex": "tent", "kind": "tent", "hp": 3, "block": 12, "prompt": "Tear Down Tent"},
	O_RUIN_WALL: {"name": "Ruin Wall", "tex": "ruin_wall", "kind": "stone", "hp": 6, "block": 0, "rect": Vector2(30, 18), "prompt": "Mine Ruin Wall", "yield_mul": 2},
	O_RUIN_WALL2: {"name": "Ruin Wall", "tex": "ruin_wall2", "kind": "stone", "hp": 6, "block": 0, "rect": Vector2(30, 18), "prompt": "Mine Ruin Wall", "yield_mul": 2},
	O_TUFT: {"name": "", "tex": "decor_tuft", "hp": 0, "block": 0},
	O_FLOWER: {"name": "", "tex": "decor_flower", "hp": 0, "block": 0},
	O_STONE: {"name": "", "tex": "decor_stone", "hp": 0, "block": 0},
	O_SHELL: {"name": "", "tex": "decor_shell", "hp": 0, "block": 0},
	O_MUSHROOM: {"name": "", "tex": "decor_mushroom", "hp": 0, "block": 0},
	O_DRIFT: {"name": "", "tex": "decor_driftwood", "hp": 0, "block": 0},
	O_REED: {"name": "", "tex": "decor_reed", "hp": 0, "block": 0},
}

var size := 128
var world_seed := 0
var tiles := PackedByteArray()
var height := PackedFloat32Array()
var objects: Array = []            # [{type, cell, hp, state}]
var gen_buildings: Array = []      # [{type, cell, hp, state, items: [[id, count], ...]}]
var spawn_cell := Vector2i.ZERO
var rng := RandomNumberGenerator.new()
var _reserved := {}                # cells that must stay free of scattered objects
var _used := {}                    # cells already holding an object


func idx(x: int, y: int) -> int:
	return y * size + x


func in_bounds(x: int, y: int) -> bool:
	return x >= 0 and y >= 0 and x < size and y < size


func tile_at(x: int, y: int) -> int:
	return tiles[idx(x, y)] if in_bounds(x, y) else T_DEEP


func is_water_at(x: int, y: int) -> bool:
	return tile_at(x, y) in WATER_TILES


static func is_water(t: int) -> bool:
	return t in WATER_TILES


static func is_land(t: int) -> bool:
	return not t in WATER_TILES


static func is_buildable(t: int) -> bool:
	return t == T_SAND or t == T_GRASS or t == T_FOREST or t == T_DIRT or t == T_BRICK or t == T_CAMP


## ---------------------------------------------------------------- generate
func generate(p_seed: int, p_size: int = 128) -> Dictionary:
	world_seed = p_seed
	size = p_size
	rng.seed = p_seed
	objects.clear()
	gen_buildings.clear()
	_reserved.clear()
	_used.clear()
	tiles.resize(size * size)
	height.resize(size * size)
	_make_heightmap()
	_classify()
	_lakes_and_rivers()
	_smooth()
	_connectivity()
	_level_water()
	_beaches()
	_forests()
	_structures()
	_scatter()
	return _pack()


func _make_heightmap() -> void:
	var noise := FastNoiseLite.new()
	noise.seed = world_seed
	noise.noise_type = FastNoiseLite.TYPE_SIMPLEX
	noise.frequency = 0.016
	noise.fractal_type = FastNoiseLite.FRACTAL_FBM
	noise.fractal_octaves = 4
	var warp := FastNoiseLite.new()
	warp.seed = world_seed + 7
	warp.noise_type = FastNoiseLite.TYPE_SIMPLEX
	warp.frequency = 0.05
	var c := size / 2.0
	for y in size:
		for x in size:
			var nx := (x + 0.5 - c) / c
			var ny := (y + 0.5 - c) / c
			var dist := sqrt(nx * nx + ny * ny)
			var coast := 1.0 - smoothstep(0.58, 1.02, dist + 0.1 * warp.get_noise_2d(x, y))
			var n := noise.get_noise_2d(x, y) * 0.5 + 0.5
			n = pow(clampf(n, 0.0, 1.0), 1.45)   # push lowlands: fewer mountains
			n += 0.10 * pow(clampf(1.0 - dist, 0.0, 1.0), 2.0)  # gentle central dome
			height[idx(x, y)] = n * coast


func _classify() -> void:
	for i in size * size:
		var h := height[i]
		if h < 0.19:
			tiles[i] = T_DEEP
		elif h < 0.265:
			tiles[i] = T_SHALLOW
		elif h < 0.305:
			tiles[i] = T_SAND
		elif h < 0.53:
			tiles[i] = T_GRASS
		elif h < 0.64:
			tiles[i] = T_ROCK
		else:
			tiles[i] = T_SNOW


func _lakes_and_rivers() -> void:
	var lake := FastNoiseLite.new()
	lake.seed = world_seed + 31
	lake.noise_type = FastNoiseLite.TYPE_SIMPLEX
	lake.frequency = 0.045
	for y in size:
		for x in size:
			var i := idx(x, y)
			var h := height[i]
			if h >= 0.33 and h < 0.46 and lake.get_noise_2d(x, y) > 0.47:
				tiles[i] = T_SHALLOW
	# rivers: walk downhill from two high points until reaching water (or a pit -> pond)
	for r in 2:
		var start := _random_high_cell()
		var cur := start
		var prev := Vector2i(-1, -1)
		for step in 600:
			var best := cur
			var best_h := height[idx(cur.x, cur.y)]
			for n in _neighbors(cur.x, cur.y):
				var nh := height[idx(n.x, n.y)]
				if nh < best_h:
					best_h = nh
					best = n
			if best == cur:
				_pond(cur, 2)
				break
			var dir := best - cur
			var side := Vector2i(dir.y, dir.x) if rng.randf() < 0.5 else Vector2i(-dir.y, -dir.x)
			cur = best
			if is_water_at(cur.x, cur.y):
				break
			if tiles[idx(cur.x, cur.y)] == T_SNOW or tiles[idx(cur.x, cur.y)] == T_ROCK:
				tiles[idx(cur.x, cur.y)] = T_ROCK  # keep mountains intact; river starts below them
				continue
			tiles[idx(cur.x, cur.y)] = T_SHALLOW
			var s := cur + side
			if in_bounds(s.x, s.y) and is_land(tiles[idx(s.x, s.y)]) and tiles[idx(s.x, s.y)] != T_ROCK and s != prev:
				tiles[idx(s.x, s.y)] = T_SHALLOW
			prev = cur


func _pond(c: Vector2i, r: int) -> void:
	for y in range(c.y - r, c.y + r + 1):
		for x in range(c.x - r, c.x + r + 1):
			if in_bounds(x, y) and Vector2(c.x - x, c.y - y).length() <= r + 0.5 and is_land(tiles[idx(x, y)]) and tiles[idx(x, y)] != T_ROCK:
				tiles[idx(x, y)] = T_SHALLOW


func _random_high_cell() -> Vector2i:
	var best := Vector2i(size / 2, size / 2)
	var best_h := -1.0
	for attempt in 40:
		var x := rng.randi_range(size / 4, size * 3 / 4)
		var y := rng.randi_range(size / 4, size * 3 / 4)
		var h := height[idx(x, y)]
		if h > best_h:
			best_h = h
			best = Vector2i(x, y)
	return best


func _neighbors(x: int, y: int) -> Array[Vector2i]:
	var out: Array[Vector2i] = []
	for dy in [-1, 0, 1]:
		for dx in [-1, 0, 1]:
			if (dx != 0 or dy != 0) and in_bounds(x + dx, y + dy):
				out.append(Vector2i(x + dx, y + dy))
	return out


## Remove single-tile noise: fill isolated water holes, drop isolated land specks.
func _smooth() -> void:
	for iteration in 2:
		var copy := tiles.duplicate()
		for y in size:
			for x in size:
				var i := idx(x, y)
				var land := 0
				var nb := _neighbors(x, y)
				for n in nb:
					if is_land(copy[idx(n.x, n.y)]):
						land += 1
				var count := nb.size()
				if is_land(copy[i]) and land <= 2:
					tiles[i] = T_SHALLOW
				elif is_water(copy[i]) and land >= count - 2:
					tiles[i] = _most_common_land(nb, copy)


func _most_common_land(nb: Array, copy: PackedByteArray) -> int:
	var counts := {}
	for n in nb:
		var t := copy[idx(n.x, n.y)]
		if is_land(t):
			counts[t] = counts.get(t, 0) + 1
	var best := T_GRASS
	var best_c := -1
	for t in counts:
		if counts[t] > best_c:
			best_c = counts[t]
			best = t
	return best


## Every landmass except the largest one becomes shallow water, so the whole
## island is reachable on foot (no loot stranded on far islets).
func _connectivity() -> void:
	var visited := PackedByteArray()
	visited.resize(size * size)
	var best := PackedInt32Array()
	for y in size:
		for x in size:
			var i := idx(x, y)
			if visited[i] or is_water(tiles[i]):
				continue
			var comp := PackedInt32Array()
			var stack: Array[int] = [i]
			visited[i] = 1
			while not stack.is_empty():
				var c: int = stack.pop_back()
				comp.append(c)
				var cx := c % size
				var cy := c / size
				for d in [[1, 0], [-1, 0], [0, 1], [0, -1]]:
					var nx: int = cx + d[0]
					var ny: int = cy + d[1]
					if in_bounds(nx, ny):
						var ni := idx(nx, ny)
						if not visited[ni] and is_land(tiles[ni]):
							visited[ni] = 1
							stack.append(ni)
			if comp.size() > best.size():
				best = comp
	visited.fill(0)
	for c in best:
		visited[c] = 1
	var removed := 0
	for i in size * size:
		if is_land(tiles[i]) and not visited[i]:
			tiles[i] = T_SHALLOW
			removed += 1
	if removed > 0:
		print("[WorldGen] removed %d unreachable land tiles" % removed)


## Any tile that ended up as water gets its height pushed below sea level so
## the 3D water plane always covers it (rivers carve their own riverbed).
func _level_water() -> void:
	for i in size * size:
		if is_water(tiles[i]):
			height[i] = minf(height[i], 0.235)


## Land next to water becomes beach (1-2 tiles wide).
func _beaches() -> void:
	var copy := tiles.duplicate()
	for y in size:
		for x in size:
			var i := idx(x, y)
			var t := copy[i]
			if is_water(t) or t == T_BRICK or t == T_CAMP:
				continue
			var d := _distance_to_water(x, y, copy)
			if d <= 1 or (d == 2 and rng.randf() < 0.4):
				tiles[i] = T_SAND


func _distance_to_water(x: int, y: int, copy: PackedByteArray) -> int:
	for r in range(1, 4):
		for dy in range(-r, r + 1):
			for dx in range(-r, r + 1):
				if maxi(absi(dx), absi(dy)) != r:
					continue
				var nx := x + dx
				var ny := y + dy
				if not in_bounds(nx, ny) or is_water(copy[idx(nx, ny)]):
					return r
	return 99


func _forests() -> void:
	var forest := FastNoiseLite.new()
	forest.seed = world_seed + 17
	forest.noise_type = FastNoiseLite.TYPE_SIMPLEX
	forest.frequency = 0.05
	for y in size:
		for x in size:
			var i := idx(x, y)
			if tiles[i] == T_GRASS and forest.get_noise_2d(x, y) > 0.08:
				tiles[i] = T_FOREST


## ---------------------------------------------------------------- structures
func _structures() -> void:
	# Spawn: the land tile closest to the centre of the island.
	spawn_cell = Vector2i(size / 2, size / 2)
	for r in range(0, size / 2):
		var found := false
		for dy in range(-r, r + 1):
			for dx in range(-r, r + 1):
				var c := Vector2i(size / 2 + dx, size / 2 + dy)
				if maxi(absi(dx), absi(dy)) != r or not in_bounds(c.x, c.y):
					continue
				if tiles[idx(c.x, c.y)] == T_GRASS or tiles[idx(c.x, c.y)] == T_FOREST:
					spawn_cell = c
					found = true
					break
			if found:
				break
		if found:
			break
	_paint_circle(spawn_cell, 2.5, T_CAMP)
	_reserve_circle(spawn_cell, 3)
	gen_buildings.append({"type": "campfire", "cell": spawn_cell + Vector2i(-1, 0), "hp": 50, "state": 1, "items": []})
	gen_buildings.append({"type": "chest", "cell": spawn_cell + Vector2i(1, 0), "hp": 60, "state": 0,
		"items": [["bandage", 2], ["berries", 4], ["wood", 3]]})
	_used[spawn_cell + Vector2i(-1, 0)] = true
	_used[spawn_cell + Vector2i(1, 0)] = true

	# Abandoned camps
	var placed: Array[Vector2i] = [spawn_cell]
	for i in 3:
		var c := _find_site(placed, 22, 20, [T_GRASS, T_FOREST])
		if c.x < 0:
			continue
		placed.append(c)
		_paint_circle(c, 2.2, T_CAMP)
		_reserve_circle(c, 3)
		_add_object(O_TENT, c + Vector2i(0, -1))
		gen_buildings.append({"type": "campfire", "cell": c + Vector2i(-1, 1), "hp": 50, "state": 1, "items": []})
		gen_buildings.append({"type": "chest", "cell": c + Vector2i(1, 1), "hp": 60, "state": 0, "items": _loot([
			["bandage", 1, 3, 0.9], ["berries", 2, 5, 1.0], ["wood", 3, 8, 0.8], ["torch", 1, 2, 0.6], ["waterskin", 1, 1, 0.4],
		])})
		_used[c + Vector2i(-1, 1)] = true
		_used[c + Vector2i(1, 1)] = true

	# Ruined stone buildings
	placed = [spawn_cell]
	for i in 3:
		var c := _find_site(placed, 26, 22, [T_GRASS])
		if c.x < 0:
			continue
		placed.append(c)
		var w := 5
		var h := 4
		var origin := c + Vector2i(-2, -2)
		for y in h:
			for x in w:
				var cell := origin + Vector2i(x, y)
				if not in_bounds(cell.x, cell.y):
					continue
				tiles[idx(cell.x, cell.y)] = T_BRICK
				_reserved[cell] = true
				var edge := x == 0 or y == 0 or x == w - 1 or y == h - 1
				if edge and not (x == 2 and (y == 0 or y == h - 1)) and rng.randf() < 0.8:
					_add_object(O_RUIN_WALL if rng.randf() < 0.5 else O_RUIN_WALL2, cell)
		gen_buildings.append({"type": "chest", "cell": c, "hp": 60, "state": 0, "items": _loot([
			["stone", 4, 10, 1.0], ["iron", 1, 3, 0.7], ["bandage", 1, 2, 0.6], ["wooden_axe", 1, 1, 0.5], ["stone_pickaxe", 1, 1, 0.4],
		])})
		_used[c] = true


func _paint_circle(c: Vector2i, r: float, t: int) -> void:
	for y in range(int(c.y - r) - 1, int(c.y + r) + 2):
		for x in range(int(c.x - r) - 1, int(c.x + r) + 2):
			if in_bounds(x, y) and Vector2(c.x - x, c.y - y).length() <= r and is_land(tiles[idx(x, y)]):
				tiles[idx(x, y)] = t


func _reserve_circle(c: Vector2i, r: int) -> void:
	for y in range(c.y - r, c.y + r + 1):
		for x in range(c.x - r, c.x + r + 1):
			_reserved[Vector2i(x, y)] = true


func _find_site(placed: Array, min_from_first: int, min_between: int, tile_types: Array) -> Vector2i:
	for attempt in 200:
		var c := Vector2i(rng.randi_range(6, size - 7), rng.randi_range(6, size - 7))
		if not tiles[idx(c.x, c.y)] in tile_types:
			continue
		if Vector2(c - placed[0]).length() < min_from_first:
			continue
		var ok := true
		for p in placed:
			if Vector2(c - p).length() < min_between:
				ok = false
				break
		if not ok:
			continue
		# require all tiles in a 7x7 area to be land
		var clear := true
		for dy in range(-3, 4):
			for dx in range(-3, 4):
				if not is_land(tile_at(c.x + dx, c.y + dy)):
					clear = false
		if clear:
			return c
	return Vector2i(-1, -1)


func _loot(table: Array) -> Array:
	var out := []
	for entry in table:
		if rng.randf() <= float(entry[3]):
			out.append([entry[0], rng.randi_range(int(entry[1]), int(entry[2]))])
	return out


## ---------------------------------------------------------------- scatter
func _add_object(type: int, cell: Vector2i, state: int = 0) -> void:
	if _used.has(cell) or not in_bounds(cell.x, cell.y):
		return
	_used[cell] = true
	objects.append({"type": type, "cell": cell, "hp": int(OBJ_INFO[type].hp), "state": state})


func _scatter() -> void:
	for y in size:
		for x in size:
			var cell := Vector2i(x, y)
			if _reserved.has(cell) or _used.has(cell):
				continue
			var i := idx(x, y)
			var t := tiles[i]
			var r := rng.randf()
			match t:
				T_FOREST:
					if r < 0.42:
						_add_object(O_PINE if height[i] > 0.46 else (O_TREE if rng.randf() < 0.75 else O_TREE2), cell)
					elif r < 0.45:
						_add_object(O_BUSH, cell, 1)
					elif r < 0.51:
						_add_object(O_MUSHROOM, cell)
					elif r < 0.58:
						_add_object(O_TUFT, cell)
				T_GRASS:
					var near_water := _distance_to_water(x, y, tiles) == 1
					if r < 0.04:
						_add_object(O_TREE if rng.randf() < 0.7 else O_TREE2, cell)
					elif r < 0.08:
						_add_object(O_BUSH, cell, 1)
					elif r < 0.14:
						_add_object(O_FLOWER, cell)
					elif r < 0.30:
						_add_object(O_TUFT, cell)
					elif r < 0.32:
						_add_object(O_MUSHROOM, cell)
					elif near_water and r < 0.56:
						_add_object(O_REED, cell)
				T_ROCK:
					if r < 0.22:
						_add_object(O_ROCK if rng.randf() < 0.6 else O_ROCK2, cell)
					elif r < 0.28:
						_add_object(O_BOULDER, cell)
					elif r < 0.34:
						_add_object(O_IRON, cell)
					elif r < 0.44:
						_add_object(O_STONE, cell)
				T_SNOW:
					if r < 0.08:
						_add_object(O_ROCK if rng.randf() < 0.5 else O_ROCK2, cell)
					elif r < 0.13:
						_add_object(O_BOULDER, cell)
				T_SAND:
					if r < 0.03:
						_add_object(O_SHELL, cell)
					elif r < 0.045:
						_add_object(O_DRIFT, cell)
					elif r < 0.06:
						_add_object(O_STONE, cell)


## ---------------------------------------------------------------- output
## Compact, network-friendly representation of the whole generation.
func _pack() -> Dictionary:
	var types := PackedInt32Array()
	var cells := PackedInt32Array()
	var hp := PackedInt32Array()
	var state := PackedByteArray()
	for o in objects:
		types.append(o.type)
		cells.append(o.cell.x)
		cells.append(o.cell.y)
		hp.append(o.hp)
		state.append(o.state)
	var blds := []
	for b in gen_buildings:
		blds.append([b.type, b.cell.x, b.cell.y, b.hp, b.state, b.items])
	return {
		"size": size,
		"seed": world_seed,
		"tiles": tiles,
		"height_q": height_bytes(),
		"spawn_x": spawn_cell.x,
		"spawn_y": spawn_cell.y,
		"obj_types": types,
		"obj_cells": cells,
		"obj_hp": hp,
		"obj_state": state,
		"buildings": blds,
	}


## Quantised heightmap (1 byte per tile) for the 3D terrain on every peer.
func height_bytes() -> PackedByteArray:
	var out := PackedByteArray()
	out.resize(height.size())
	for i in height.size():
		out[i] = int(clampf(height[i], 0.0, 1.0) * 255.0)
	return out


static func unpack_buildings(blds: Array) -> Array:
	var out := []
	for b in blds:
		out.append({"type": b[0], "cell": Vector2i(b[1], b[2]), "hp": b[3], "state": b[4], "items": b[5]})
	return out
