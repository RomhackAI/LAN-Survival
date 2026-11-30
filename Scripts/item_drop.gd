extends Node2D
## An item stack lying on the ground (dropped by a player, dropped by the host
## when an inventory is full, or left behind by a slain enemy). Bobs gently.

var id := -1
var item := ""
var count := 1

@onready var sprite: Sprite2D = $Sprite2D

var _t := 0.0


func _ready() -> void:
	name = str(id)
	_t = randf() * TAU
	sprite.texture = Items.get_icon(item)
	sprite.offset = Vector2(0, -6)


func _process(delta: float) -> void:
	_t += delta
	sprite.offset.y = -6.0 + sin(_t * 3.0) * 2.0
