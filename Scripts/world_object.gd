extends StaticBody2D
## A generated world object: tree, rock, iron deposit, berry bush, decoration,
## tent or ruin wall. Everything is configured from WorldGen.OBJ_INFO.

var id := -1
var type := 0
var cell := Vector2i.ZERO
var hp := 1
var state := 0            # bushes: 1 = berries ready
var blocking := false
var reach := 0.0          # extra interaction distance for tall sprites

@onready var sprite: Sprite2D = $Sprite2D
@onready var shape: CollisionShape2D = $CollisionShape2D

var _base_offset := Vector2.ZERO
var _tween: Tween


func _ready() -> void:
	name = str(id)
	var info: Dictionary = WorldGen.OBJ_INFO.get(type, {})
	var tex: Texture2D = load("res://Assets/Environment/%s.png" % str(info.get("tex", "decor_tuft")))
	sprite.texture = tex
	_base_offset = Vector2(0, -tex.get_height() / 2.0 + 2.0)
	sprite.offset = _base_offset
	blocking = float(info.get("block", 0)) > 0.0 or info.has("rect")
	if blocking:
		if info.has("rect"):
			var r := RectangleShape2D.new()
			r.size = info.rect
			shape.shape = r
			shape.position = Vector2(0, -info.rect.y / 2.0 + 2.0)
		else:
			var c := CircleShape2D.new()
			c.radius = float(info.block)
			shape.shape = c
			shape.position = Vector2(0, -2)
	else:
		shape.disabled = true
		collision_layer = 0
	reach = maxf(0.0, tex.get_height() - 36.0) * 0.5
	if info.get("kind", "") == "berries":
		reach = 6.0
	set_state(state)


func interactable() -> bool:
	var info: Dictionary = WorldGen.OBJ_INFO.get(type, {})
	if not info.has("kind"):
		return false
	if info.kind == "berries" and state == 0:
		return false
	return true


func prompt_text() -> String:
	return str(WorldGen.OBJ_INFO.get(type, {}).get("prompt", ""))


## Host broadcast: someone hit this object -> shake + flash.
func on_hit(new_hp: int) -> void:
	hp = new_hp
	if hp <= 0:
		return   # object_removed follows immediately
	if _tween != null and _tween.is_valid():
		_tween.kill()
	sprite.offset = _base_offset + Vector2(3, 0)
	sprite.modulate = Color(1.7, 1.7, 1.7)
	_tween = create_tween()
	_tween.tween_property(sprite, "offset", _base_offset, 0.25).set_trans(Tween.TRANS_ELASTIC).set_ease(Tween.EASE_OUT)
	_tween.parallel().tween_property(sprite, "modulate", Color.WHITE, 0.18)


func set_state(s: int) -> void:
	if s == state and sprite.texture != null and type != WorldGen.O_BUSH:
		return
	state = s
	if type == WorldGen.O_BUSH:
		sprite.texture = load("res://Assets/Environment/bush_%s.png" % ("berries" if s == 1 else "empty"))
		if s == 1:
			sprite.scale = Vector2(0.5, 0.5)
			var t := create_tween()
			t.tween_property(sprite, "scale", Vector2.ONE, 0.5).set_trans(Tween.TRANS_BACK).set_ease(Tween.EASE_OUT)
