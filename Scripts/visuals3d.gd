class_name V3
extends RefCounted
## Static factory for every 3D mesh and material in the game.
##
## Everything is built procedurally from primitives (boxes, cylinders,
## spheres) baked into ArrayMeshes with vertex colours, so the whole world
## shares ONE vertex-colour material (one shader, cheap batching) and no
## external assets are needed. Models are deliberately low-poly / faceted.

const SHIRT_COLORS: Array[Color] = [
	Color(0.85, 0.27, 0.24), Color(0.24, 0.47, 0.85), Color(0.27, 0.66, 0.35),
	Color(0.91, 0.77, 0.28), Color(0.54, 0.31, 0.82), Color(0.91, 0.48, 0.18),
	Color(0.18, 0.71, 0.69), Color(0.88, 0.44, 0.71),
]

static var _cache: Dictionary = {}


## The one shared vertex-colour material.
##
## IMPORTANT: this engine/renderer combination loses the directional light on
## meshes whose vertex format carries anything beyond position+normal+UV
## (ARRAY_COLOR and ARRAY_TEX_UV2 both trigger it). Colours are therefore
## quantised to 5 bits per channel, packed into the plain UV attribute and
## decoded through a shared lookup texture - keeping the vertex format
## minimal while still giving every vertex its own colour.
static func mat() -> ShaderMaterial:
	if not _cache.has("mat"):
		_cache["mat"] = _make_vc_shader()
	return _cache["mat"]


static func _vc_shader_code() -> String:
	# The 15-bit colour index (5 bits per channel) travels in the UV attribute
	# and is decoded with plain arithmetic: no texture sampling, so no colour
	# space conversion can touch it (see the note in V3.mat()).
	return """
shader_type spatial;
render_mode cull_disabled;

uniform vec3 emission_col = vec3(0.0);
uniform float emission_energy = 0.0;

varying vec2 vcol_uv;

void vertex() {
	vcol_uv = UV;
}

void fragment() {
	float lo = floor(vcol_uv.x * 256.0 - 0.5);
	float hi = floor(vcol_uv.y * 128.0 - 0.5);
	float idx = hi * 256.0 + lo;
	float r = floor(idx / 1024.0);
	float g = floor(mod(idx, 1024.0) / 32.0);
	float b = mod(idx, 32.0);
	ALBEDO = vec3(r, g, b) / 31.0;
	ROUGHNESS = 1.0;
	SPECULAR = 0.1;
	EMISSION = emission_col * emission_energy;
}
"""


static func _make_vc_shader() -> ShaderMaterial:
	var sh := Shader.new()
	sh.code = _vc_shader_code()
	var m := ShaderMaterial.new()
	m.shader = sh
	return m


## UV coordinate carrying the 15-bit packed colour index for a vertex.
static func pack_uv(color: Color) -> Vector2:
	var idx := (int(clampf(color.r, 0.0, 1.0) * 31.0) << 10) \
		| (int(clampf(color.g, 0.0, 1.0) * 31.0) << 5) \
		| int(clampf(color.b, 0.0, 1.0) * 31.0)
	return Vector2((float(idx & 255) + 0.5) / 256.0, (float(idx >> 8) + 0.5) / 128.0)


## Owned copy of the vertex-colour shader for one entity (hit flash).
static func vc_owned() -> ShaderMaterial:
	var m: ShaderMaterial = mat().duplicate()
	return m


## Set the flash emission on an owned VC shader material.
static func set_flash(m: ShaderMaterial, energy: float, color: Color = Color(0.95, 0.3, 0.25)) -> void:
	m.set_shader_parameter("emission_col", Vector3(color.r, color.g, color.b))
	m.set_shader_parameter("emission_energy", energy)


## Flat untextured coloured material (cached per colour).
static func flat(color: Color) -> StandardMaterial3D:
	var key := "flat_%s" % color.to_html()
	if not _cache.has(key):
		var m := StandardMaterial3D.new()
		m.albedo_color = color
		m.roughness = 1.0
		m.cull_mode = BaseMaterial3D.CULL_DISABLED
		_cache[key] = m
	return _cache[key]


## Emissive unshaded material for flames (opaque: transparent materials
## mis-sort in the compatibility renderer here).
static func flame_mat() -> StandardMaterial3D:
	if not _cache.has("flame"):
		var m := StandardMaterial3D.new()
		m.albedo_color = Color(1.0, 0.62, 0.18)
		m.emission_enabled = true
		m.emission = Color(1.0, 0.55, 0.15)
		m.emission_energy_multiplier = 2.2
		m.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
		m.cull_mode = BaseMaterial3D.CULL_DISABLED
		_cache["flame"] = m
	return _cache["flame"]


## Cached BoxMesh of a given size (shared by every rig part).
static func box_mesh(size: Vector3) -> BoxMesh:
	var key := "box_%s" % [size]
	if not _cache.has(key):
		var b := BoxMesh.new()
		b.size = size
		_cache[key] = b
	return _cache[key]


## Coloured box baked with vertex colours, for rigged parts that must show
## their colour through the shared vertex-colour material (flash tinting).
static func part_box(size: Vector3, color: Color) -> ArrayMesh:
	var key := "part_%s_%s" % [size, color.to_html()]
	if not _cache.has(key):
		var b := Baker.new()
		b.box(size, Vector3.ZERO, 0.0, color)
		_cache[key] = b.commit()
	return _cache[key]


## Translucent material for the building ghost preview.
static func ghost_mat(ok: bool) -> StandardMaterial3D:
	var key := "ghost_%s" % str(ok)
	if not _cache.has(key):
		var m := StandardMaterial3D.new()
		m.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
		m.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
		m.albedo_color = Color(0.35, 1.0, 0.45, 0.38) if ok else Color(1.0, 0.25, 0.2, 0.34)
		m.emission_enabled = true
		m.emission = Color(0.35, 1.0, 0.45, 1.0) if ok else Color(1.0, 0.25, 0.2, 1.0)
		m.emission_energy_multiplier = 0.35
		m.cull_mode = BaseMaterial3D.CULL_DISABLED
		_cache[key] = m
	return _cache[key]


## ------------------------------------------------------------------ baker
## Accumulates coloured primitives into a single ArrayMesh.
class Baker:
	var st := SurfaceTool.new()

	func _init() -> void:
		st.begin(Mesh.PRIMITIVE_TRIANGLES)

	func vert(v: Vector3, n: Vector3, c: Color) -> void:
		# Colour smuggled through UV into the shared decode LUT (see V3.mat()).
		st.set_uv(V3.pack_uv(c))
		st.set_normal(n)
		st.add_vertex(v)

	## Four corners; `normal` is the RIGHT side to view the quad from (Godot
	## front faces are clockwise seen from the normal - the emission order is
	## reversed because the compat renderer flips normals on back faces,
	## which would silently kill the sun light on every Baker mesh).
	func quad(a: Vector3, b: Vector3, c: Vector3, d: Vector3, color: Color, normal: Vector3) -> void:
		vert(a, normal, color)
		vert(c, normal, color)
		vert(b, normal, color)
		vert(a, normal, color)
		vert(d, normal, color)
		vert(c, normal, color)

	func commit(material: Material = null) -> ArrayMesh:
		var mesh := st.commit()
		if material != null:
			mesh.surface_set_material(0, material)
		return mesh

	## Axis-aligned box, optionally rotated around Y and offset.
	func box(size: Vector3, at := Vector3.ZERO, yaw := 0.0, color := Color(1, 1, 1)) -> void:
		var basis := Basis(Vector3.UP, yaw)
		var hx := size.x * 0.5
		var hy := size.y * 0.5
		var hz := size.z * 0.5
		var corner := func(sx: float, sy: float, sz: float) -> Vector3:
			return at + basis * Vector3(sx * hx, sy * hy, sz * hz)
		var up := basis * Vector3.UP
		var down := -up
		var px := basis * Vector3.RIGHT
		var nx := -px
		var pz := basis * Vector3.BACK
		var nz := -pz
		quad(corner.call(-1, 1, 1), corner.call(1, 1, 1), corner.call(1, 1, -1), corner.call(-1, 1, -1), color, up)
		quad(corner.call(-1, -1, -1), corner.call(1, -1, -1), corner.call(1, -1, 1), corner.call(-1, -1, 1), color, down)
		quad(corner.call(1, -1, -1), corner.call(1, 1, -1), corner.call(1, 1, 1), corner.call(1, -1, 1), color, px)
		quad(corner.call(-1, -1, 1), corner.call(-1, 1, 1), corner.call(-1, 1, -1), corner.call(-1, -1, -1), color, nx)
		quad(corner.call(-1, -1, 1), corner.call(1, -1, 1), corner.call(1, 1, 1), corner.call(-1, 1, 1), color, pz)
		quad(corner.call(1, -1, -1), corner.call(-1, -1, -1), corner.call(-1, 1, -1), corner.call(1, 1, -1), color, nz)

	## Vertical cylinder / cone (r1 = top radius, 0 for cone), 8-ish sides.
	func cyl(r0: float, r1: float, h: float, at := Vector3.ZERO, color := Color(1, 1, 1), segs := 8, yaw := 0.0) -> void:
		var basis := Basis(Vector3.UP, yaw)
		var ring := func(th: float, r: float, y: float) -> Vector3:
			return at + basis * Vector3(cos(th) * r, y, sin(th) * r)
		var pt := PackedVector3Array()
		var pb := PackedVector3Array()
		for i in segs:
			var th0 := TAU * i / segs
			var th1 := TAU * (i + 1) / segs
			var a0: Vector3 = ring.call(th0, r0, 0.0)
			var a1: Vector3 = ring.call(th1, r0, 0.0)
			var b0: Vector3 = ring.call(th0, r1, h)
			var b1: Vector3 = ring.call(th1, r1, h)
			var mid := (a0 + a1 + b0 + b1) * 0.25
			var normal := (mid - at - basis * Vector3(0, h * 0.5, 0)).normalized()
			if r1 > 0.01:
				quad(a1, a0, b0, b1, color, normal)
			else:
				vert(a0, normal, color)
				vert(a1, normal, color)
				vert(b0, Vector3.UP, color)
			pt.append(b1)
			pb.append(a1)
		if r1 > 0.01:   # top cap
			for i in segs:
				var i2 := (i + 1) % segs
				var up := basis * Vector3.UP
				vert(pt[i], up, color)
				vert(pt[i2], up, color)
				vert(at + basis * Vector3(0, h, 0), up, color)
		if r0 > 0.01:   # bottom cap
			for i in segs:
				var i2 := (i + 1) % segs
				var down := -(basis * Vector3.UP)
				vert(pb[i2], down, color)
				vert(pb[i], down, color)
				vert(at, down, color)

	## Faceted UV sphere, squashed by `squash` (y scale).
	func sphere(r: float, at := Vector3.ZERO, color := Color(1, 1, 1), segs := 7, rings := 4, squash := 1.0) -> void:
		var rows: Array[PackedVector3Array] = []
		var cols: Array[PackedVector3Array] = []
		for j in rings + 1:
			var row := PackedVector3Array()
			var phi := PI * j / float(rings) - PI * 0.5
			for i in segs:
				var th := TAU * i / segs
				row.append(at + Vector3(cos(phi) * cos(th) * r, sin(phi) * r * squash, cos(phi) * sin(th) * r))
			rows.append(row)
			cols.append(row)
		for j in rings:
			for i in segs:
				var i2 := (i + 1) % segs
				var a := rows[j][i]
				var b := rows[j][i2]
				var c := rows[j + 1][i2]
				var d := rows[j + 1][i]
				var normal := ((a + b + c + d) * 0.25 - at).normalized()
				quad(b, a, d, c, color, normal)


## ------------------------------------------------------------------ objects
## One baked mesh per world-object type (vertex colours + shared material).
static func object_mesh(key: String) -> ArrayMesh:
	if _cache.has("obj_" + key):
		return _cache["obj_" + key]
	var b := Baker.new()
	match key:
		"tree":
			b.cyl(3.4, 4.4, 17, Vector3(0, 0, 0), Color(0.41, 0.27, 0.16))
			b.sphere(15.0, Vector3(0, 26, 0), Color(0.20, 0.44, 0.17), 7, 4)
			b.sphere(11.5, Vector3(6, 34, 3), Color(0.26, 0.51, 0.21), 6, 3)
			b.sphere(9.0, Vector3(-7, 31, -3), Color(0.23, 0.47, 0.19), 6, 3)
		"tree2":
			b.cyl(3.0, 4.0, 14, Vector3(0, 0, 0), Color(0.44, 0.29, 0.17))
			b.sphere(12.5, Vector3(0, 22, 0), Color(0.24, 0.48, 0.20), 7, 4)
			b.sphere(9.5, Vector3(-6, 29, 2), Color(0.29, 0.54, 0.23), 6, 3)
			b.sphere(8.0, Vector3(5, 27, -5), Color(0.27, 0.52, 0.22), 6, 3)
		"pine":
			b.cyl(2.6, 3.4, 12, Vector3(0, 0, 0), Color(0.36, 0.24, 0.14))
			b.cyl(13.0, 0.0, 16, Vector3(0, 10, 0), Color(0.14, 0.35, 0.20))
			b.cyl(9.5, 0.0, 13, Vector3(0, 22, 0), Color(0.16, 0.38, 0.22))
			b.cyl(6.0, 0.0, 10, Vector3(0, 32, 0), Color(0.18, 0.41, 0.24))
		"rock":
			b.sphere(9.0, Vector3(0, 6, 0), Color(0.50, 0.50, 0.53), 6, 3, 0.75)
			b.sphere(4.5, Vector3(6, 3, 4), Color(0.45, 0.45, 0.48), 5, 2, 0.8)
		"rock2":
			b.sphere(8.0, Vector3(0, 7, 0), Color(0.47, 0.46, 0.44), 6, 3, 1.05)
			b.sphere(4.0, Vector3(-5, 3, -4), Color(0.43, 0.42, 0.40), 5, 2, 0.8)
		"iron":
			b.sphere(9.5, Vector3(0, 6, 0), Color(0.44, 0.43, 0.46), 6, 3, 0.8)
			for p in [Vector3(4, 11, 2), Vector3(-3, 12, -4), Vector3(-4, 10, 5), Vector3(3, 9, -5)]:
				var q: Vector3 = p
				b.box(Vector3(3.2, 3.2, 3.2), q, 0.7, Color(0.78, 0.45, 0.22))
				b.box(Vector3(2.6, 2.6, 2.6), q + Vector3(1, 1.5, 0), 0.3, Color(0.85, 0.55, 0.3))
		"boulder":
			b.sphere(16.0, Vector3(0, 10, 0), Color(0.42, 0.42, 0.45), 7, 4, 0.72)
			b.sphere(7.0, Vector3(9, 4, 7), Color(0.38, 0.38, 0.41), 5, 2, 0.85)
			b.sphere(6.0, Vector3(-8, 4, -6), Color(0.40, 0.40, 0.43), 5, 2, 0.85)
		"bush_full":
			b.sphere(9.0, Vector3(0, 6, 0), Color(0.19, 0.47, 0.22), 6, 3, 0.8)
			b.sphere(6.0, Vector3(5, 4, 3), Color(0.22, 0.50, 0.24), 5, 2, 0.8)
			for i in 8:
				var th := TAU * i / 8.0
				var p := Vector3(cos(th) * 7.0, 9.0 + sin(th * 2.0) * 2.0, sin(th) * 7.0)
				b.sphere(1.7, p, Color(0.85, 0.16, 0.26), 4, 2)
		"bush_empty":
			b.sphere(9.0, Vector3(0, 6, 0), Color(0.24, 0.40, 0.24), 6, 3, 0.8)
			b.sphere(6.0, Vector3(5, 4, 3), Color(0.26, 0.43, 0.26), 5, 2, 0.8)
		"tent":
			b.box(Vector3(13, 16, 1.8), Vector3(-5.5, 7, 0), 0.0, Color(0.66, 0.56, 0.42))
			b.box(Vector3(13, 16, 1.8), Vector3(5.5, 7, 0), 0.0, Color(0.60, 0.51, 0.38))
			b.box(Vector3(1.6, 15, 1.6), Vector3(0, 7.2, 0), 0.0, Color(0.5, 0.42, 0.32))
			b.box(Vector3(6, 9, 1.0), Vector3(0, 4.5, -2.2), 0.0, Color(0.12, 0.10, 0.08))
		"ruin_wall":
			b.box(Vector3(30, 16, 13), Vector3(0, 8, 0), 0.0, Color(0.56, 0.54, 0.50))
			b.box(Vector3(11, 7, 13), Vector3(-8, 19, 0), 0.0, Color(0.60, 0.58, 0.54))
			b.box(Vector3(30, 2.2, 15), Vector3(0, 1.2, 0), 0.0, Color(0.47, 0.45, 0.42))
		"ruin_wall2":
			b.box(Vector3(30, 20, 13), Vector3(0, 10, 0), 0.0, Color(0.53, 0.51, 0.48))
			b.box(Vector3(9, 6, 13), Vector3(6, 23, 0), 0.0, Color(0.58, 0.56, 0.52))
			b.box(Vector3(30, 2.2, 15), Vector3(0, 1.2, 0), 0.0, Color(0.45, 0.43, 0.41))
		_:
			b.sphere(8.0, Vector3(0, 6, 0), Color(0.3, 0.5, 0.3), 5, 2)
	var mesh := b.commit(mat())
	_cache["obj_" + key] = mesh
	return mesh


## Static clutter (grass tufts, flowers, pebbles...). Never changes, so it is
## baked once into a single mesh together with the ground clutter pass.
static func bake_decor(b: Baker, type: int, at: Vector3, hash: int) -> void:
	var yaw := fmod(float(hash % 360) * 0.01745, TAU)
	match type:
		WorldGen.O_TUFT:
			for i in 3:
				var dx := float((hash >> (i * 3)) % 7 - 3)
				b.cyl(0.1, 1.6, 6.0, at + Vector3(dx, 0, (hash % 5) - 2), Color(0.33, 0.55, 0.26), 4)
		WorldGen.O_FLOWER:
			var petals: Color = [Color(0.9, 0.35, 0.45), Color(0.95, 0.8, 0.3), Color(0.75, 0.5, 0.9)][hash % 3]
			b.cyl(0.1, 0.5, 5.0, at, Color(0.3, 0.52, 0.25), 4)
			b.sphere(1.7, at + Vector3(0, 5.6, 0), petals, 4, 2)
		WorldGen.O_STONE:
			b.sphere(2.2, at + Vector3(0, 1.4, 0), Color(0.52, 0.52, 0.54), 4, 2, 0.7)
		WorldGen.O_SHELL:
			b.sphere(2.4, at + Vector3(0, 1.0, 0), Color(0.93, 0.88, 0.82), 5, 2, 0.5)
		WorldGen.O_MUSHROOM:
			b.cyl(0.9, 1.1, 3.5, at, Color(0.88, 0.82, 0.7), 5)
			b.cyl(2.8, 0.0, 2.4, at + Vector3(0, 3.5, 0), Color(0.75, 0.25, 0.2), 6)
		WorldGen.O_DRIFT:
			b.box(Vector3(13, 2.5, 3.5), at + Vector3(0, 1.2, 0), yaw, Color(0.62, 0.52, 0.40))
			b.box(Vector3(7, 2, 2.5), at + Vector3(4, 3.0, 2), yaw + 0.6, Color(0.55, 0.46, 0.36))
		WorldGen.O_REED:
			for i in 4:
				var dx := float((hash >> i) % 5 - 2)
				b.cyl(0.12, 0.9, 10.0 + (hash % 4), at + Vector3(dx * 1.6, 0, (hash % 3) - 1), Color(0.45, 0.55, 0.28), 3)


## ------------------------------------------------------------------ buildings
## Baked "solid" mesh per building type; doors / chests / flames are rigs.
static func building_mesh(type: String) -> ArrayMesh:
	if _cache.has("bld_" + type):
		return _cache["bld_" + type]
	var b := Baker.new()
	match type:
		"wall":
			b.box(Vector3(30, 34, 8), Vector3(0, 17, 0), 0.0, Color(0.55, 0.40, 0.24))
			b.box(Vector3(32, 4, 10), Vector3(0, 36, 0), 0.0, Color(0.40, 0.29, 0.18))
			b.box(Vector3(32, 3, 10), Vector3(0, 1.5, 0), 0.0, Color(0.42, 0.31, 0.19))
			b.box(Vector3(3, 34, 9), Vector3(-9, 17, 0), 0.0, Color(0.48, 0.35, 0.21))
			b.box(Vector3(3, 34, 9), Vector3(9, 17, 0), 0.0, Color(0.48, 0.35, 0.21))
		"door":
			b.box(Vector3(4, 38, 5), Vector3(-14, 19, 0), 0.0, Color(0.42, 0.30, 0.18))
			b.box(Vector3(4, 38, 5), Vector3(14, 19, 0), 0.0, Color(0.42, 0.30, 0.18))
			b.box(Vector3(32, 4, 6), Vector3(0, 38, 0), 0.0, Color(0.40, 0.29, 0.18))
		"door_panel":
			b.box(Vector3(24, 33, 3.5), Vector3(0, 0, 0), 0.0, Color(0.52, 0.38, 0.23))
			b.box(Vector3(24, 3, 4), Vector3(0, 10, 0), 0.0, Color(0.44, 0.32, 0.20))
			b.box(Vector3(24, 3, 4), Vector3(0, 22, 0), 0.0, Color(0.44, 0.32, 0.20))
			b.box(Vector3(3, 4, 5), Vector3(10, 16, 0), 0.0, Color(0.85, 0.68, 0.25))
		"floor":
			b.box(Vector3(32, 1.4, 32), Vector3(0, 0.7, 0), 0.0, Color(0.58, 0.45, 0.29))
			b.box(Vector3(32, 0.7, 3), Vector3(0, 1.5, -8), 0.0, Color(0.47, 0.36, 0.23))
			b.box(Vector3(32, 0.7, 3), Vector3(0, 1.5, 8), 0.0, Color(0.47, 0.36, 0.23))
		"chest":
			b.box(Vector3(24, 13, 16), Vector3(0, 6.5, 0), 0.0, Color(0.45, 0.32, 0.20))
			b.box(Vector3(26, 2.5, 18), Vector3(0, 1.2, 0), 0.0, Color(0.36, 0.26, 0.16))
		"chest_lid":
			b.box(Vector3(24, 6, 16), Vector3(0, 3, 8), 0.0, Color(0.50, 0.36, 0.23))
			b.box(Vector3(4, 4, 3), Vector3(0, 6, 16), 0.0, Color(0.85, 0.68, 0.25))
		"campfire":
			for i in 6:
				var th := TAU * i / 6.0
				b.sphere(2.8, Vector3(cos(th) * 9.0, 1.5, sin(th) * 9.0), Color(0.48, 0.47, 0.5), 4, 2, 0.75)
			b.cyl(1.8, 1.8, 13, Vector3(-3, 1.8, 0), Color(0.35, 0.23, 0.13), 5, 0.5)
			b.cyl(1.8, 1.8, 13, Vector3(3, 1.8, 0), Color(0.31, 0.20, 0.12), 5, -0.5)
			b.cyl(1.6, 1.6, 11, Vector3(0, 1.5, -3), Color(0.38, 0.25, 0.15), 5, 1.2)
		"torch":
			b.cyl(1.1, 1.4, 36, Vector3(0, 18, 0), Color(0.42, 0.29, 0.17), 5)
			b.sphere(2.0, Vector3(0, 36, 0), Color(0.30, 0.24, 0.18), 4, 2)
		_:
			b.box(Vector3(20, 20, 20), Vector3(0, 10, 0), 0.0, Color(0.5, 0.5, 0.5))
	var mesh := b.commit(mat())
	_cache["bld_" + type] = mesh
	return mesh


## Flame cone (emissive).
static func flame_mesh(r: float, h: float) -> ArrayMesh:
	var key := "flame_%d_%d" % [int(r * 10), int(h * 10)]
	if _cache.has(key):
		return _cache[key]
	var b := Baker.new()
	b.cyl(r, 0.0, h, Vector3(0, 0, 0), Color(1.0, 0.75, 0.3), 6)
	var mesh := b.commit(flame_mat())
	_cache[key] = mesh
	return mesh


## Slash arc: flat ring segment in the XZ plane.
static func slash_mesh() -> ArrayMesh:
	if _cache.has("slash"):
		return _cache["slash"]
	var b := Baker.new()
	var r_in := 16.0
	var r_out := 42.0
	var segs := 10
	var arc := 1.9
	for i in segs:
		var t0 := -arc * 0.5 + arc * i / segs
		var t1 := -arc * 0.5 + arc * (i + 1) / segs
		var n := Vector3.UP
		var a := Vector3(cos(t0) * r_in, 0, sin(t0) * r_in)
		var bb := Vector3(cos(t1) * r_in, 0, sin(t1) * r_in)
		var c := Vector3(cos(t1) * r_out, 0, sin(t1) * r_out)
		var d := Vector3(cos(t0) * r_out, 0, sin(t0) * r_out)
		b.quad(a, d, c, bb, Color(1, 1, 1, 0.85), n)
	var mesh := b.commit()
	_cache["slash"] = mesh
	return mesh


## ------------------------------------------------------------------ terrain
## The island as one big vertex-coloured mesh. Cell colours are bilinearly
## blended at the corners so biomes flow into each other; brightness jitter
## keeps the big faces from looking flat.
const TILE_COLORS := {
	WorldGen.T_DEEP: Color(0.22, 0.38, 0.52),
	WorldGen.T_SHALLOW: Color(0.55, 0.70, 0.72),
	WorldGen.T_SAND: Color(0.93, 0.85, 0.66),
	WorldGen.T_GRASS: Color(0.49, 0.70, 0.33),
	WorldGen.T_FOREST: Color(0.34, 0.53, 0.27),
	WorldGen.T_ROCK: Color(0.56, 0.56, 0.58),
	WorldGen.T_SNOW: Color(0.95, 0.96, 0.99),
	WorldGen.T_DIRT: Color(0.54, 0.44, 0.30),
	WorldGen.T_BRICK: Color(0.60, 0.56, 0.52),
	WorldGen.T_CAMP: Color(0.69, 0.59, 0.42),
}


static func terrain_mesh(tiles: PackedByteArray, heights: PackedFloat32Array, size: int, tile: int, sea: float, hscale: float) -> ArrayMesh:
	var n := size + 1
	var verts := PackedVector3Array()
	var normals := PackedVector3Array()
	var uvs := PackedVector2Array()      # packed vertex colours (see V3.mat)
	verts.resize(n * n)
	normals.resize(n * n)
	uvs.resize(n * n)
	for j in n:
		for i in n:
			var x := float(i * tile)
			var z := float(j * tile)
			var h := _bilinear(heights, size, x / tile - 0.5, z / tile - 0.5)
			var y := (h - sea) * hscale
			var v := n * j + i
			verts[v] = Vector3(x, y, z)
			# smooth normal from the height gradient
			var hl := _bilinear(heights, size, (x - 12.0) / tile - 0.5, z / tile - 0.5)
			var hr := _bilinear(heights, size, (x + 12.0) / tile - 0.5, z / tile - 0.5)
			var hu := _bilinear(heights, size, x / tile - 0.5, (z - 12.0) / tile - 0.5)
			var hd := _bilinear(heights, size, x / tile - 0.5, (z + 12.0) / tile - 0.5)
			var grad_x := (hr - hl) * hscale / 24.0
			var grad_z := (hd - hu) * hscale / 24.0
			normals[v] = Vector3(-grad_x, 1.0, -grad_z).normalized()
			# colour: blend of the 4 nearest cells + jitter + cliff shading
			var col := _terrain_color_at(tiles, size, x / tile - 0.5, z / tile - 0.5)
			var jit := 0.94 + 0.12 * (_hash2(i, j) % 100) / 100.0
			var slope := clampf(1.0 - (absf(grad_x) + absf(grad_z)) * 0.38, 0.68, 1.0)
			uvs[v] = V3.pack_uv(Color(col.r * jit * slope, col.g * jit * slope, col.b * jit * slope))
	var indices := PackedInt32Array()
	indices.resize(size * size * 6)
	var ptr := 0
	for j in size:
		for i in size:
			var v00 := n * j + i
			var v10 := v00 + 1
			var v01 := n * (j + 1) + i
			var v11 := v01 + 1
			indices[ptr] = v11
			indices[ptr + 1] = v01
			indices[ptr + 2] = v00
			indices[ptr + 3] = v10
			indices[ptr + 4] = v11
			indices[ptr + 5] = v00
			ptr += 6
	var arrays := []
	arrays.resize(Mesh.ARRAY_MAX)
	arrays[Mesh.ARRAY_VERTEX] = verts
	arrays[Mesh.ARRAY_NORMAL] = normals
	arrays[Mesh.ARRAY_TEX_UV] = uvs
	arrays[Mesh.ARRAY_INDEX] = indices
	var mesh := ArrayMesh.new()
	mesh.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arrays)
	mesh.surface_set_material(0, mat())
	return mesh


static func _terrain_color_at(tiles: PackedByteArray, size: int, gx: float, gz: float) -> Color:
	var x0 := clampi(int(floor(gx)), 0, size - 1)
	var z0 := clampi(int(floor(gz)), 0, size - 1)
	var x1 := mini(x0 + 1, size - 1)
	var z1 := mini(z0 + 1, size - 1)
	var fx := clampf(gx - x0, 0.0, 1.0)
	var fz := clampf(gz - z0, 0.0, 1.0)
	var c00: Color = TILE_COLORS.get(tiles[z0 * size + x0], Color(0.4, 0.6, 0.3))
	var c10: Color = TILE_COLORS.get(tiles[z0 * size + x1], Color(0.4, 0.6, 0.3))
	var c01: Color = TILE_COLORS.get(tiles[z1 * size + x0], Color(0.4, 0.6, 0.3))
	var c11: Color = TILE_COLORS.get(tiles[z1 * size + x1], Color(0.4, 0.6, 0.3))
	return c00.lerp(c10, fx).lerp(c01.lerp(c11, fx), fz)


static func _bilinear(arr: PackedFloat32Array, size: int, gx: float, gz: float) -> float:
	var x0 := clampi(int(floor(gx)), 0, size - 1)
	var z0 := clampi(int(floor(gz)), 0, size - 1)
	var x1 := mini(x0 + 1, size - 1)
	var z1 := mini(z0 + 1, size - 1)
	var fx := clampf(gx - x0, 0.0, 1.0)
	var fz := clampf(gz - z0, 0.0, 1.0)
	var a := lerpf(arr[z0 * size + x0], arr[z0 * size + x1], fx)
	var b := lerpf(arr[z1 * size + x0], arr[z1 * size + x1], fx)
	return lerpf(a, b, fz)


static func _hash2(x: int, y: int) -> int:
	var h := x * 374761393 + y * 668265263
	h = (h ^ (h >> 13)) * 1274126177
	return absi(h ^ (h >> 16))
