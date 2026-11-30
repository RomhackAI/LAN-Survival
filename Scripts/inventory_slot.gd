extends Button
## One inventory / hotbar / chest slot. Shows an item icon + stack count and
## supports Godot drag & drop between slots (and onto the world = throw away).

signal slot_clicked(slot: int, button: int)
signal drop_received(from_slot: int, from_container: int, to_slot: int, to_container: int)

var slot := -1
var is_hotbar := false
var container_id := -1          # -1 = player inventory, otherwise the chest building id
var stack: Dictionary = {}

@onready var item_icon: TextureRect = $Icon
@onready var count_label: Label = $Count
@onready var key_label: Label = $Key
@onready var highlight: Panel = $Highlight


func _ready() -> void:
	custom_minimum_size = Vector2(52, 52)
	focus_mode = FOCUS_NONE
	key_label.visible = false
	highlight.visible = false
	var sb := StyleBoxFlat.new()
	sb.bg_color = Color(0, 0, 0, 0)
	sb.border_color = Color(1.0, 0.92, 0.45)
	sb.set_border_width_all(3)
	sb.set_corner_radius_all(4)
	highlight.add_theme_stylebox_override("panel", sb)
	display(stack)


func _gui_input(event: InputEvent) -> void:
	if event is InputEventMouseButton and event.pressed:
		if event.button_index == MOUSE_BUTTON_LEFT or event.button_index == MOUSE_BUTTON_RIGHT:
			slot_clicked.emit(slot, event.button_index)
			accept_event()


func display(s: Dictionary) -> void:
	stack = s
	if s.is_empty():
		item_icon.texture = null
		count_label.text = ""
		tooltip_text = ""
	else:
		item_icon.texture = Items.get_icon(str(s.id))
		count_label.text = str(s.count) if int(s.count) > 1 else ""
		var it := Items.get_item(str(s.id))
		tooltip_text = "%s\n%s" % [it.get("name", s.id), it.get("desc", "")]


func set_selected(on: bool) -> void:
	highlight.visible = on


## ------------------------------------------------------------------ drag & drop
func _get_drag_data(_pos: Vector2) -> Variant:
	if stack.is_empty():
		return null
	var preview := TextureRect.new()
	preview.texture = item_icon.texture
	preview.custom_minimum_size = Vector2(32, 32)
	preview.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	preview.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
	preview.size = Vector2(32, 32)
	preview.modulate.a = 0.85
	set_drag_preview(preview)
	return {"slot": slot, "container": container_id}


func _can_drop_data(_pos: Vector2, data: Variant) -> bool:
	if typeof(data) != TYPE_DICTIONARY or not data.has("slot"):
		return false
	return int(data.slot) != slot or int(data.container) != container_id


func _drop_data(_pos: Vector2, data: Variant) -> void:
	drop_received.emit(int(data.slot), int(data.container), slot, container_id)
