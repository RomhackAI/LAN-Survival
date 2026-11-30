class_name RecipeRow
extends PanelContainer
## One row in the crafting list: icon, name, material cost (missing items are
## flagged) and a Craft button. Built in code; refresh() updates the colours.

signal craft_requested(recipe_index: int)

var recipe_index := -1
var recipe: Dictionary = {}

var _cost_label: Label
var _craft_button: Button
var _icon: TextureRect


func setup(index: int) -> void:
	recipe_index = index
	recipe = Items.recipes[index]
	var sb := StyleBoxFlat.new()
	sb.bg_color = Color(0.14, 0.17, 0.18, 0.9)
	sb.set_corner_radius_all(4)
	sb.set_content_margin_all(6)
	add_theme_stylebox_override("panel", sb)
	var row := HBoxContainer.new()
	row.add_theme_constant_override("separation", 10)
	add_child(row)
	_icon = TextureRect.new()
	_icon.custom_minimum_size = Vector2(36, 36)
	_icon.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	_icon.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
	_icon.texture = Items.get_icon(str(recipe.id))
	_icon.tooltip_text = str(Items.get_item(str(recipe.id)).get("desc", ""))
	row.add_child(_icon)
	var text := VBoxContainer.new()
	text.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	text.add_theme_constant_override("separation", 0)
	row.add_child(text)
	var name_label := Label.new()
	var amount := int(recipe.get("amount", 1))
	name_label.text = Items.display_name(str(recipe.id)) + ("  x%d" % amount if amount > 1 else "")
	name_label.add_theme_font_size_override("font_size", 15)
	text.add_child(name_label)
	_cost_label = Label.new()
	_cost_label.add_theme_font_size_override("font_size", 12)
	text.add_child(_cost_label)
	_craft_button = Button.new()
	_craft_button.text = "Craft"
	_craft_button.custom_minimum_size = Vector2(74, 36)
	_craft_button.pressed.connect(func() -> void: craft_requested.emit(recipe_index))
	row.add_child(_craft_button)
	refresh(null)


func refresh(inv: Inventory) -> void:
	if inv == null:
		_cost_label.text = Crafting.cost_text(recipe, null)
		_craft_button.disabled = true
		return
	var miss := Crafting.missing(inv, recipe)
	_cost_label.text = Crafting.cost_text(recipe, inv)
	_cost_label.add_theme_color_override("font_color", Color(1.0, 0.5, 0.45) if not miss.is_empty() else Color(0.8, 0.9, 0.75))
	_craft_button.disabled = not Crafting.has_room(inv, recipe)
