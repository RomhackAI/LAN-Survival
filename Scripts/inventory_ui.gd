extends Control
## Inventory + crafting panel (Tab / I / C). Also hosts the shared chest view
## when a chest is open. All changes are requests to the host; the host
## re-sends the authoritative inventory which refresh() displays.

const INV_SLOTS := 32
const CHEST_SLOTS := 24

var world: Node2D
var open_chest_id := -1
var open_chest := Inventory.new(CHEST_SLOTS)

var _rows: Array = []

@onready var panel: PanelContainer = $Panel
@onready var grid: GridContainer = $Panel/Box/HBox/Left/Grid
@onready var chest_grid: GridContainer = $Panel/Box/HBox/Left/ChestGrid
@onready var chest_title: Label = $Panel/Box/HBox/Left/ChestTitle
@onready var recipe_list: VBoxContainer = $Panel/Box/HBox/Right/Scroll/RecipeList


func _ready() -> void:
	visible = false
	chest_grid.visible = false
	chest_title.visible = false
	var slot_scene: PackedScene = load("res://UI/InventorySlot.tscn")
	for i in INV_SLOTS:
		var s := slot_scene.instantiate()
		s.slot = i
		grid.add_child(s)
		s.slot_clicked.connect(_on_inv_clicked)
		s.drop_received.connect(_on_drop)
	for i in CHEST_SLOTS:
		var s := slot_scene.instantiate()
		s.slot = i
		s.container_id = -2
		chest_grid.add_child(s)
		s.slot_clicked.connect(_on_chest_clicked)
		s.drop_received.connect(_on_drop)
	for i in Items.recipes.size():
		var row := RecipeRow.new()
		row.setup(i)
		row.craft_requested.connect(func(idx: int) -> void: world.req_craft(idx))
		recipe_list.add_child(row)
		_rows.append(row)


## ------------------------------------------------------------------ open / close
func toggle() -> void:
	if visible:
		close()
	else:
		open()


func open() -> void:
	visible = true
	world.hud.set_gameplay_hints(false)
	refresh()


func close() -> void:
	if not visible:
		return
	if open_chest_id >= 0:
		world.req_chest_close(open_chest_id)
		open_chest_id = -1
	chest_grid.visible = false
	chest_title.visible = false
	visible = false
	world.hud.set_gameplay_hints(true)


func refresh() -> void:
	if world == null:
		return
	for i in INV_SLOTS:
		var s = grid.get_child(i)
		s.display(world.inventory.get_slot(i))
		s.set_selected(i == world.selected_slot)
	if open_chest_id >= 0:
		for i in CHEST_SLOTS:
			chest_grid.get_child(i).display(open_chest.get_slot(i))
	for row in _rows:
		row.refresh(world.inventory)


## ------------------------------------------------------------------ chests
## Host -> viewer: contents of the chest that was just opened / changed.
func receive_chest(id: int, slots: Array) -> void:
	open_chest_id = id
	open_chest.deserialize(slots)
	for i in CHEST_SLOTS:
		chest_grid.get_child(i).container_id = id
	chest_grid.visible = true
	chest_title.visible = true
	chest_title.text = "CHEST  (drag items between chest and inventory)"
	visible = true
	world.hud.set_gameplay_hints(false)
	refresh()


## Chest was closed (by us or because we walked away / it was destroyed).
func close_chest(id: int = -1) -> void:
	if open_chest_id < 0 or (id != -1 and id != open_chest_id):
		return
	open_chest_id = -1
	chest_grid.visible = false
	chest_title.visible = false
	refresh()


## ------------------------------------------------------------------ slot events
func _on_inv_clicked(slot: int, button: int) -> void:
	if button == MOUSE_BUTTON_RIGHT:
		world.req_use(slot)
	elif slot < 8:
		world.req_select(slot)


func _on_chest_clicked(slot: int, _button: int) -> void:
	world.req_chest_move(open_chest_id, false, slot, _best_inv_slot(open_chest.get_slot(slot)))


func _best_inv_slot(stack: Dictionary) -> int:
	if not stack.is_empty():
		for i in INV_SLOTS:
			var s = world.inventory.slots[i]
			if s != null and s.id == stack.id and s.count < Items.get_stack(str(s.id)):
				return i
	for i in INV_SLOTS:
		if world.inventory.slots[i] == null:
			return i
	return 0


func _on_drop(from_slot: int, from_container: int, to_slot: int, to_container: int) -> void:
	if from_container == -1 and to_container == -1:
		world.req_move(from_slot, to_slot)
	elif from_container == -1 and to_container >= 0:
		world.req_chest_move(to_container, true, from_slot, to_slot)
	elif from_container >= 0 and to_container == -1:
		world.req_chest_move(from_container, false, from_slot, to_slot)


## Click on the dark area outside the panel closes it.
func _gui_input(event: InputEvent) -> void:
	if event is InputEventMouseButton and event.pressed and event.button_index == MOUSE_BUTTON_LEFT:
		if not panel.get_global_rect().has_point(event.position):
			close()
			accept_event()


## Dragging a stack out of the panel throws it on the ground.
func _can_drop_data(pos: Vector2, data: Variant) -> bool:
	if typeof(data) != TYPE_DICTIONARY or not data.has("slot"):
		return false
	if int(data.get("container", -1)) != -1:
		return false
	return not panel.get_global_rect().has_point(pos)


func _drop_data(_pos: Vector2, data: Variant) -> void:
	world.req_move(int(data.slot), -1)
