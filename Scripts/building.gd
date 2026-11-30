class_name Building
extends StaticBody2D
## A placed structure: wall, door, floor, chest, campfire or torch.
## Solid buildings live in the y-sorted Entities/Buildings layer; floors go to
## the unsorted Floors layer. Doors toggle collision with their state.

const MAX_HP := {"wall": 100.0, "door": 80.0, "floor": 40.0, "chest": 60.0, "campfire": 50.0, "torch": 20.0}
const TEXTURES := {
	"wall": ["Buildings/wall.png"],
	"door": ["Buildings/door_closed.png", "Buildings/door_open.png"],
	"floor": ["Buildings/floor.png"],
	"chest": ["Buildings/chest_closed.png", "Buildings/chest_open.png"],
	"campfire": ["Buildings/campfire_0.png", "Buildings/campfire_1.png"],
	"torch": ["Buildings/torch_0.png", "Buildings/torch_1.png"],
}
const FLICKER := ["campfire", "torch"]

var id := -1
var type := "wall"
var cell := Vector2i.ZERO
var hp := 100.0
var state := 0            # door: 1 = open, chest: 1 = open lid, campfire: 1 = lit
var world: Node2D
var reach := 10.0

@onready var sprite: Sprite2D = $Sprite2D
@onready var shape: CollisionShape2D = $CollisionShape2D

var light: PointLight2D
var _anim := 0.0
var _frame := 0
var _time := 0.0
var _tween: Tween


static func texture_for(t: String) -> Texture2D:
	var list: Array = TEXTURES.get(t, [])
	if list.is_empty():
		return null
	return load("res://Assets/" + str(list[0]))


func _ready() -> void:
	name = str(id)
	sprite.texture = texture_for(type)
	var is_floor := type == "floor"
	sprite.offset = Vector2.ZERO if is_floor else Vector2(0, -sprite.texture.get_height() / 2.0)
	match type:
		"floor", "campfire":
			shape.disabled = true
			collision_layer = 0
		"chest":
			var r := RectangleShape2D.new()
			r.size = Vector2(20, 12)
			shape.shape = r
			shape.position = Vector2(0, -6)
		"torch":
			var c := CircleShape2D.new()
			c.radius = 3.0
			shape.shape = c
			shape.position = Vector2(0, -2)
		_:
			var r2 := RectangleShape2D.new()
			r2.size = Vector2(32, 20)
			shape.shape = r2
			shape.position = Vector2(0, -10)
	if type in FLICKER:
		light = PointLight2D.new()
		light.texture = load("res://Assets/Fx/light.png")
		light.texture_scale = 3.0 if type == "campfire" else 2.0
		light.energy = 1.25
		light.position = Vector2(0, -14)
		add_child(light)
	set_state(state)


func _process(delta: float) -> void:
	if type not in FLICKER or light == null:
		return
	_time += delta
	_anim += delta
	if _anim >= 0.16:
		_anim = 0.0
		_frame = 1 - _frame
		sprite.texture = load("res://Assets/%s" % str(TEXTURES[type][_frame]))
	# lights only matter at night; flicker a little
	var night: float = world.day_night.night_factor if world != null else 0.0
	var base := 1.25 if type == "campfire" else 0.9
	light.enabled = night > 0.03
	light.energy = base * night * (1.0 + 0.12 * sin(_time * 11.0) + 0.06 * sin(_time * 23.7))


func interactable() -> bool:
	return type == "chest" or type == "door" or type == "campfire"


func prompt_text() -> String:
	match type:
		"chest":
			return "Open Chest"
		"door":
			return "Close Door" if state == 1 else "Open Door"
		"campfire":
			return "Cook Meat"
	return ""


func set_state(s: int) -> void:
	state = s
	match type:
		"door":
			sprite.texture = load("res://Assets/%s" % str(TEXTURES.door[1 if s == 1 else 0]))
			shape.set_deferred("disabled", s == 1)
			collision_layer = 0 if s == 1 else 8
		"chest":
			sprite.texture = load("res://Assets/%s" % str(TEXTURES.chest[1 if s == 1 else 0]))
		"campfire":
			if s == 0 and light != null:   # unlit campfire (never generated, but just in case)
				light.energy = 0.0
				sprite.texture = load("res://Assets/Buildings/campfire_unlit.png")
				set_process(false)


## Host broadcast after damage: flash red and (for walls) look cracked.
func take_damage_visual(new_hp: float) -> void:
	hp = new_hp
	if _tween != null and _tween.is_valid():
		_tween.kill()
	sprite.modulate = Color(1.8, 0.6, 0.6)
	_tween = create_tween()
	var cracked := 1.0 - clampf(hp / float(MAX_HP.get(type, 50.0)), 0.0, 1.0)
	_tween.tween_property(sprite, "modulate", Color.WHITE.lerp(Color(0.55, 0.5, 0.5), cracked), 0.2)
