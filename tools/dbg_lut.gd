extends SceneTree
## UV/V3.mat verification scene.
##   A: plain material, albedo (0.516, 0.129, 0) - reference
##   B: V3.mat() on a mesh whose UVs are pack_uv(0.516, 0.129, 0)
##   C: shader with a constant ALBEDO (0.516, 0.129, 0)
##   D: shader showing the raw UV it receives (multiplied for visibility)
##   godot --path . -s tools/dbg_lut.gd --resolution 640x360

var cam: Camera3D


func _initialize() -> void:
	var r := root
	cam = Camera3D.new()
	cam.position = Vector3(0, 30, 62)
	cam.fov = 40.0
	r.add_child(cam)
	cam.make_current()
	var sun := DirectionalLight3D.new()
	sun.light_energy = 1.0
	r.add_child(sun)
	await process_frame
	sun.look_at_from_position(Vector3(0, 100, 150), Vector3.ZERO, Vector3.UP)
	cam.look_at(Vector3(0, 0, 0), Vector3.UP)
	var env := Environment.new()
	env.background_mode = Environment.BG_COLOR
	env.background_color = Color(0.05, 0.05, 0.06)
	env.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR
	env.ambient_light_color = Color(0.5, 0.53, 0.6)
	env.ambient_light_energy = 1.0
	var we := WorldEnvironment.new()
	we.environment = env
	r.add_child(we)

	var quad := QuadMesh.new()
	quad.size = Vector2(24, 24)

	var a := MeshInstance3D.new()
	a.mesh = quad
	var am := StandardMaterial3D.new()
	am.albedo_color = Color(0.516, 0.129, 0.0)
	a.material_override = am
	a.position = Vector3(-39, 6, 0)
	r.add_child(a)

	var packed := V3.pack_uv(Color(0.516, 0.129, 0.0))
	print("[DBG] packed uv = ", packed)
	var arrays := []
	arrays.resize(Mesh.ARRAY_MAX)
	arrays[Mesh.ARRAY_VERTEX] = PackedVector3Array([Vector3(-12, -12, 0), Vector3(12, -12, 0), Vector3(12, 12, 0), Vector3(-12, 12, 0)])
	arrays[Mesh.ARRAY_NORMAL] = PackedVector3Array([Vector3.BACK, Vector3.BACK, Vector3.BACK, Vector3.BACK])
	arrays[Mesh.ARRAY_TEX_UV] = PackedVector2Array([packed, packed, packed, packed])
	arrays[Mesh.ARRAY_INDEX] = PackedInt32Array([2, 1, 0, 3, 2, 0])

	var b := MeshInstance3D.new()
	var bmesh := ArrayMesh.new()
	bmesh.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arrays)
	b.mesh = bmesh
	b.material_override = V3.mat()
	b.position = Vector3(-13, 6, 0)
	r.add_child(b)

	var c := MeshInstance3D.new()
	c.mesh = quad.duplicate()
	var csh := Shader.new()
	csh.code = "shader_type spatial;\nrender_mode cull_disabled;\nvoid fragment() {\n\tALBEDO = vec3(0.516, 0.129, 0.0);\n\tROUGHNESS = 1.0;\n\tSPECULAR = 0.1;\n}"
	var cm := ShaderMaterial.new()
	cm.shader = csh
	c.material_override = cm
	c.position = Vector3(13, 6, 0)
	r.add_child(c)

	var d := MeshInstance3D.new()
	var dmesh := ArrayMesh.new()
	dmesh.add_surface_from_arrays(Mesh.PRIMITIVE_TRIANGLES, arrays)
	d.mesh = dmesh
	var dsh := Shader.new()
	dsh.code = "shader_type spatial;\nrender_mode cull_disabled;\nvarying vec2 vuv;\nvoid vertex() { vuv = UV; }\nvoid fragment() {\n\tALBEDO = vec3(vuv, 0.5);\n\tROUGHNESS = 1.0;\n\tSPECULAR = 0.1;\n}"
	var dm := ShaderMaterial.new()
	dm.shader = dsh
	d.material_override = dm
	d.position = Vector3(39, 6, 0)
	r.add_child(d)

	await process_frame
	for node in [["A", a], ["B", b], ["C", c], ["D", d]]:
		print("[DBG] %s screen=%s" % [node[0], cam.unproject_position(node[1].position)])
	for i in 6:
		await process_frame
	var img := r.get_texture().get_image()
	img.save_png("/tmp/opencode/lut_test.png")
	print("[DBG] saved")
	quit()


func _process(_delta: float) -> bool:
	return false
