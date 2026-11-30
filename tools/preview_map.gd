extends SceneTree
## Dev tool: renders a preview PNG of a generated island.
##   godot --headless --path . -s tools/preview_map.gd
## Optional: --seed=12345 --size=128

const T_COLORS := {
	0: Color("1f4e8c"), 1: Color("3b7fc4"), 2: Color("e3d39a"), 3: Color("5da345"), 4: Color("3f7f3a"),
	5: Color("8a8f94"), 6: Color("eef3f7"), 7: Color("9b7653"), 8: Color("a9a9b3"), 9: Color("7f6a4a"),
}
const O_COLORS := {
	0: Color("2d6b2b"), 1: Color("57a847"), 2: Color("245938"), 3: Color("555a60"), 4: Color("555a60"),
	5: Color("d96b3b"), 6: Color("3a3a40"), 7: Color("d8365a"), 20: Color("b8743e"), 21: Color("222222"), 22: Color("222222"),
}


func _init() -> void:
	var p_seed := 12345
	var size := 128
	for arg in OS.get_cmdline_user_args():
		if arg.begins_with("--seed="):
			p_seed = int(arg.get_slice("=", 1))
		elif arg.begins_with("--size="):
			size = int(arg.get_slice("=", 1))
	var gen = load("res://Scripts/world_gen.gd").new()
	var t0 := Time.get_ticks_msec()
	var data: Dictionary = gen.generate(p_seed, size)
	var ms := Time.get_ticks_msec() - t0
	var counts := {}
	for t in data.tiles:
		counts[t] = counts.get(t, 0) + 1
	print("generated %dx%d in %d ms" % [size, size, ms])
	print("tiles: ", counts)
	print("objects: ", data.obj_types.size(), " buildings: ", data.buildings.size(), " spawn: ", data.spawn_x, ",", data.spawn_y)
	var S := 8 if size <= 96 else 4
	var img := Image.create(size * S, size * S, false, Image.FORMAT_RGBA8)
	for y in size:
		for x in size:
			var t: int = data.tiles[y * size + x]
			var c: Color = T_COLORS.get(t, Color.MAGENTA)
			img.fill_rect(Rect2i(x * S, y * S, S, S), c)
	for i in data.obj_types.size():
		var ty: int = data.obj_types[i]
		if O_COLORS.has(ty):
			img.fill_rect(Rect2i(data.obj_cells[i * 2] * S + 2, data.obj_cells[i * 2 + 1] * S + 2, S - 4, S - 4), O_COLORS[ty])
	for b in data.buildings:
		img.fill_rect(Rect2i(b[1] * S, b[2] * S, S, S), Color.YELLOW)
	img.fill_rect(Rect2i(data.spawn_x * S - 2, data.spawn_y * S - 2, S + 4, S + 4), Color.RED)
	img.save_png("res://tools/preview_map.png")
	print("wrote tools/preview_map.png")
	quit()
