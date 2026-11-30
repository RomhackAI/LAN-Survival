extends Node
## Autoload "Items" - the item database and the crafting recipe list.
##
## Item fields:
##   name / desc   - UI text
##   stack         - max stack size (1 = tool)
##   tool          - {resource_kind: gather_power} e.g. {"wood": 3}
##   damage        - weapon damage when used to attack
##   food / drink  - {"hunger": n} / {"thirst": n} restored when consumed
##   heal          - health restored when consumed
##   consume_to    - item left behind after consuming (e.g. empty waterskin)
##   place         - building type placed when used

const ICON_DIR := "res://Assets/Items/"

var items: Dictionary = {}
var recipes: Array = []
var _icons: Dictionary = {}


func _ready() -> void:
	items = {
		# ---- resources -----------------------------------------------------
		"wood": {"name": "Wood", "stack": 99, "desc": "Basic building material. Chop trees."},
		"stone": {"name": "Stone", "stack": 99, "desc": "Used for tools. Mine rocks."},
		"leaves": {"name": "Leaves", "stack": 99, "desc": "Basic crafting material. From bushes and trees."},
		"iron": {"name": "Iron", "stack": 99, "desc": "Advanced material. Needs a pickaxe."},
		# ---- food / drink / medical ----------------------------------------
		"berries": {"name": "Berries", "stack": 99, "food": {"hunger": 15}, "desc": "Restores 15 hunger."},
		"raw_meat": {"name": "Raw Meat", "stack": 99, "food": {"hunger": 10}, "desc": "Cook it at a campfire. Raw: +10 hunger."},
		"cooked_meat": {"name": "Cooked Meat", "stack": 99, "food": {"hunger": 40}, "desc": "Restores 40 hunger."},
		"waterskin": {"name": "Waterskin (Empty)", "stack": 10, "desc": "Fill it at the water's edge with E."},
		"waterskin_full": {"name": "Waterskin (Full)", "stack": 10, "drink": {"thirst": 50}, "consume_to": "waterskin", "desc": "Right-click to drink. +50 thirst."},
		"bandage": {"name": "Bandage", "stack": 20, "heal": 30, "desc": "Right-click to use. +30 health."},
		# ---- tools ---------------------------------------------------------
		"wooden_axe": {"name": "Wooden Axe", "stack": 1, "tool": {"wood": 3}, "damage": 10, "desc": "Chops trees 3x faster. 10 damage."},
		"stone_axe": {"name": "Stone Axe", "stack": 1, "tool": {"wood": 4}, "damage": 16, "desc": "Chops trees 4x faster. 16 damage."},
		"iron_axe": {"name": "Iron Axe", "stack": 1, "tool": {"wood": 6}, "damage": 22, "desc": "Chops trees 6x faster. 22 damage."},
		"stone_pickaxe": {"name": "Stone Pickaxe", "stack": 1, "tool": {"stone": 3, "iron": 3}, "damage": 8, "desc": "Mines 3x faster and can mine iron."},
		"iron_pickaxe": {"name": "Iron Pickaxe", "stack": 1, "tool": {"stone": 5, "iron": 5}, "damage": 12, "desc": "Mines 5x faster. 12 damage."},
		"stone_sword": {"name": "Stone Sword", "stack": 1, "damage": 25, "desc": "A sturdy weapon. 25 damage."},
		"iron_sword": {"name": "Iron Sword", "stack": 1, "damage": 40, "desc": "A deadly weapon. 40 damage."},
		# ---- placeables ----------------------------------------------------
		"campfire": {"name": "Campfire", "stack": 20, "place": "campfire", "desc": "Cook meat (E) and light the night."},
		"torch": {"name": "Torch", "stack": 50, "place": "torch", "damage": 6, "desc": "Placeable light. Holding it also lights your way."},
		"wall": {"name": "Wooden Wall", "stack": 50, "place": "wall", "desc": "Blocks enemies. 100 HP."},
		"door": {"name": "Wooden Door", "stack": 20, "place": "door", "desc": "Open / close with E. 80 HP."},
		"floor": {"name": "Wooden Floor", "stack": 99, "place": "floor", "desc": "Decorative flooring."},
		"chest": {"name": "Storage Chest", "stack": 10, "place": "chest", "desc": "Shared storage for the whole team."},
	}
	recipes = [
		{"id": "wooden_axe", "amount": 1, "cost": {"wood": 5, "stone": 2}, "cat": "Tools"},
		{"id": "stone_pickaxe", "amount": 1, "cost": {"wood": 3, "stone": 5}, "cat": "Tools"},
		{"id": "stone_axe", "amount": 1, "cost": {"wood": 4, "stone": 6}, "cat": "Tools"},
		{"id": "stone_sword", "amount": 1, "cost": {"wood": 2, "stone": 8}, "cat": "Tools"},
		{"id": "iron_pickaxe", "amount": 1, "cost": {"wood": 2, "iron": 6}, "cat": "Tools"},
		{"id": "iron_axe", "amount": 1, "cost": {"wood": 2, "iron": 6}, "cat": "Tools"},
		{"id": "iron_sword", "amount": 1, "cost": {"wood": 2, "iron": 10}, "cat": "Tools"},
		{"id": "campfire", "amount": 1, "cost": {"wood": 8, "stone": 4}, "cat": "Building"},
		{"id": "wall", "amount": 1, "cost": {"wood": 6}, "cat": "Building"},
		{"id": "door", "amount": 1, "cost": {"wood": 5}, "cat": "Building"},
		{"id": "floor", "amount": 2, "cost": {"wood": 4}, "cat": "Building"},
		{"id": "chest", "amount": 1, "cost": {"wood": 10}, "cat": "Building"},
		{"id": "torch", "amount": 2, "cost": {"wood": 2, "leaves": 1}, "cat": "Building"},
		{"id": "bandage", "amount": 1, "cost": {"leaves": 4}, "cat": "Survival"},
		{"id": "waterskin", "amount": 1, "cost": {"leaves": 6, "wood": 2}, "cat": "Survival"},
	]


func get_item(id: String) -> Dictionary:
	return items.get(id, {})


func display_name(id: String) -> String:
	return get_item(id).get("name", id.capitalize())


func get_stack(id: String) -> int:
	return get_item(id).get("stack", 99)


func get_icon(id: String) -> Texture2D:
	if id.is_empty() or not items.has(id):
		return null
	if not _icons.has(id):
		var path := ICON_DIR + id + ".png"
		_icons[id] = load(path) if ResourceLoader.exists(path) else null
	return _icons[id]


## Gathering power of a held item against "wood", "stone" or "iron".
## Bare hands: 1 vs wood/stone, 0 vs iron (a pickaxe is required).
func gather_power(tool_id: String, kind: String) -> int:
	var it := get_item(tool_id)
	if kind == "iron":
		return int(it.get("tool", {}).get("iron", 0))
	if it.has("tool"):
		return int(it["tool"].get(kind, 1))
	return 1


func damage_of(tool_id: String) -> int:
	return int(get_item(tool_id).get("damage", 5))


func is_placeable(id: String) -> bool:
	return get_item(id).has("place")
