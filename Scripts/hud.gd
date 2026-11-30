extends CanvasLayer
## HUD: stat bars, clock, player list, interaction prompt, hotbar, chat,
## notifications, death screen and loading overlay. Also routes the UI keys
## (Tab inventory, C crafting, Enter chat, Escape menu).

const SHIRT_COLORS := [Color("d8453e"), Color("3e78d8"), Color("44a85a"), Color("e8c547"), Color("8a4fd0"), Color("e87a2e"), Color("2eb5b0"), Color("e070b5")]
const NOTIFY_COLORS := {"info": Color(0.95, 0.97, 0.9), "good": Color(0.55, 0.95, 0.55), "warn": Color(0.98, 0.85, 0.4), "error": Color(1.0, 0.45, 0.4)}
const MAX_CHAT_LINES := 9
const CHAT_FADE := 14.0

var world: Node2D
var chat_open := false

@onready var hp_bar: ProgressBar = $Root/Stats/HpRow/HpBar
@onready var hunger_bar: ProgressBar = $Root/Stats/HungerRow/HungerBar
@onready var thirst_bar: ProgressBar = $Root/Stats/ThirstRow/ThirstBar
@onready var clock_label: Label = $Root/TopRight/Clock
@onready var players_label: Label = $Root/TopRight/Players
@onready var prompt_label: Label = $Root/Prompt
@onready var build_hint: Label = $Root/BuildHint
@onready var notifications: VBoxContainer = $Root/Notifications
@onready var hotbar: HBoxContainer = $Root/Hotbar
@onready var chat_log: VBoxContainer = $Root/Chat/ChatLog
@onready var chat_input: LineEdit = $Root/Chat/ChatInput
@onready var death_screen: Control = $Root/DeathScreen
@onready var respawn_label: Label = $Root/DeathScreen/Center/Box/RespawnLabel
@onready var loading: Control = $Root/Loading
@onready var loading_label: Label = $Root/Loading/Center/LoadingLabel
@onready var damage_flash: ColorRect = $Root/DamageFlash

var _chat_lines: Array = []
var _death_timer := 0.0
var _hints_visible := true


func _ready() -> void:
	chat_input.visible = false
	death_screen.visible = false
	loading.visible = false
	damage_flash.color = Color(0.8, 0.0, 0.0, 0.0)
	Network.chat_received.connect(_on_chat)
	chat_input.text_submitted.connect(_on_chat_submitted)
	_style_bar(hp_bar, Color(0.85, 0.25, 0.25))
	_style_bar(hunger_bar, Color(0.9, 0.6, 0.2))
	_style_bar(thirst_bar, Color(0.3, 0.6, 0.95))
	for i in hotbar.get_child_count():
		var slot = hotbar.get_child(i)
		slot.slot = i
		slot.is_hotbar = true
		slot.key_label.visible = true
		slot.key_label.text = str(i + 1)
		slot.slot_clicked.connect(_on_hotbar_clicked)
		slot.drop_received.connect(func(from_slot: int, _fc: int, to_slot: int, _tc: int) -> void:
			world.req_move(from_slot, to_slot))
	set_prompt("")
	build_hint.text = ""
	update_clock()


func _process(_delta: float) -> void:
	if world == null or not world.world_ready:
		return
	var t: Dictionary = world.find_interactable()
	set_prompt(str(t.get("prompt", "")))
	if death_screen.visible:
		_death_timer = maxf(0.0, _death_timer - _delta)
		respawn_label.text = "Respawning in %d ..." % int(ceil(_death_timer))


func _style_bar(bar: ProgressBar, fill: Color) -> void:
	var bg := StyleBoxFlat.new()
	bg.bg_color = Color(0.05, 0.05, 0.08, 0.75)
	bg.border_color = Color(0.85, 0.85, 0.75, 0.9)
	bg.set_border_width_all(2)
	bg.set_corner_radius_all(3)
	var fg := StyleBoxFlat.new()
	fg.bg_color = fill
	fg.set_corner_radius_all(2)
	fg.content_margin_left = 2
	fg.content_margin_right = 2
	fg.content_margin_top = 2
	fg.content_margin_bottom = 2
	bar.add_theme_stylebox_override("background", bg)
	bar.add_theme_stylebox_override("fill", fg)
	bar.show_percentage = false


## ------------------------------------------------------------------ keys
func _unhandled_input(event: InputEvent) -> void:
	if world == null or not world.world_ready or loading.visible:
		return
	if chat_open:
		if event.is_action_pressed("pause"):
			_close_chat()
			get_viewport().set_input_as_handled()
		return
	if event.is_action_pressed("chat"):
		if not world.inventory_ui.visible and not world.pause_menu.visible:
			_open_chat()
			get_viewport().set_input_as_handled()
	elif event.is_action_pressed("inventory") or event.is_action_pressed("crafting"):
		world.inventory_ui.toggle()
		get_viewport().set_input_as_handled()
	elif event.is_action_pressed("pause"):
		if world.inventory_ui.visible:
			world.inventory_ui.close()
		else:
			world.pause_menu.toggle()
		get_viewport().set_input_as_handled()


## ------------------------------------------------------------------ stats
func update_stats(p: Node2D) -> void:
	hp_bar.max_value = p.max_hp
	hp_bar.value = p.hp
	hunger_bar.value = p.hunger
	thirst_bar.value = p.thirst
	(hp_bar.get_theme_stylebox("fill") as StyleBoxFlat).bg_color = Color(0.85, 0.25, 0.25) if p.hp > 30.0 else Color(1.0, 0.1, 0.1)
	(hunger_bar.get_theme_stylebox("fill") as StyleBoxFlat).bg_color = Color(0.9, 0.6, 0.2) if p.hunger > 20.0 else Color(1.0, 0.3, 0.1)
	(thirst_bar.get_theme_stylebox("fill") as StyleBoxFlat).bg_color = Color(0.3, 0.6, 0.95) if p.thirst > 20.0 else Color(0.9, 0.3, 0.9)


func update_clock() -> void:
	if world == null:
		return
	var dn: Node = world.day_night
	clock_label.text = "Day %d    %s  %s" % [dn.day, dn.clock_text(), dn.phase_text()]


func update_players() -> void:
	var names: Array[String] = []
	for peer in Network.players:
		names.append(str(Network.players[peer].get("name", "?")))
	players_label.text = "Players %d/%d\n%s" % [Network.players.size(), Network.MAX_PLAYERS, ", ".join(names)]


func flash_damage() -> void:
	damage_flash.color = Color(0.8, 0.0, 0.0, 0.35)
	var t := create_tween()
	t.tween_property(damage_flash, "color:a", 0.0, 0.4)


## ------------------------------------------------------------------ inventory
func refresh_inventory() -> void:
	if world == null:
		return
	for i in hotbar.get_child_count():
		var slot = hotbar.get_child(i)
		slot.display(world.inventory.get_slot(i))
		slot.set_selected(i == world.selected_slot)
	if world.inventory_ui != null:
		world.inventory_ui.refresh()


func _on_hotbar_clicked(slot: int, button: int) -> void:
	if button == MOUSE_BUTTON_RIGHT:
		world.req_use(slot)
	else:
		world.req_select(slot)


## Hide hotbar / prompt / controls while a full-screen panel (inventory) is open.
func set_gameplay_hints(on: bool) -> void:
	_hints_visible = on
	$Root/Hotbar.visible = on
	$Root/Controls.visible = on
	if not on:
		prompt_label.visible = false
		build_hint.visible = false


## ------------------------------------------------------------------ prompts
func set_prompt(text: String) -> void:
	if text.is_empty() or not _hints_visible:
		prompt_label.visible = false
	else:
		prompt_label.text = "[E]  " + text
		prompt_label.visible = true


func set_build_hint(type: String, ok: bool) -> void:
	if type.is_empty() or not _hints_visible:
		build_hint.visible = false
		return
	if ok:
		build_hint.text = "Left click: place %s" % Items.display_name(type)
	else:
		build_hint.text = "Cannot place %s here" % Items.display_name(type)
	build_hint.visible = true


func notify(text: String, kind: String = "info") -> void:
	var label := Label.new()
	label.text = text
	label.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	label.add_theme_color_override("font_color", NOTIFY_COLORS.get(kind, Color.WHITE))
	label.add_theme_color_override("font_outline_color", Color(0, 0, 0, 0.9))
	label.add_theme_constant_override("outline_size", 4)
	notifications.add_child(label)
	while notifications.get_child_count() > 5:
		_free_label(notifications.get_child(0))
		notifications.remove_child(notifications.get_child(0))
	label.modulate.a = 0.0
	var t := create_tween()
	label.set_meta("tween", t)
	t.tween_property(label, "modulate:a", 1.0, 0.12)
	t.tween_interval(2.2)
	t.tween_property(label, "modulate:a", 0.0, 0.6)
	t.tween_callback(label.queue_free)


## ------------------------------------------------------------------ death / loading
func show_death() -> void:
	_death_timer = 6.0
	death_screen.visible = true


func hide_death() -> void:
	death_screen.visible = false


func show_loading(text: String) -> void:
	loading_label.text = text
	loading.visible = true


func hide_loading() -> void:
	loading.visible = false


## ------------------------------------------------------------------ chat
func _open_chat() -> void:
	chat_open = true
	chat_input.visible = true
	chat_input.text = ""
	chat_input.placeholder_text = "Say something... (Esc to cancel)"
	chat_input.grab_focus()
	for line in _chat_lines:
		line.modulate.a = 1.0


func _close_chat() -> void:
	chat_open = false
	chat_input.visible = false
	chat_input.release_focus()


func _on_chat_submitted(text: String) -> void:
	_close_chat()
	Network.send_chat(text)


func _on_chat(sender: String, text: String, color: int) -> void:
	var label := Label.new()
	label.add_theme_color_override("font_outline_color", Color(0, 0, 0, 0.9))
	label.add_theme_constant_override("outline_size", 3)
	label.add_theme_font_size_override("font_size", 13)
	if sender.is_empty():
		label.text = text
		label.add_theme_color_override("font_color", Color(0.8, 0.8, 0.85))
	else:
		label.text = "%s: %s" % [sender, text]
		label.add_theme_color_override("font_color", SHIRT_COLORS[color % SHIRT_COLORS.size()])
	chat_log.add_child(label)
	_chat_lines.append(label)
	while _chat_lines.size() > MAX_CHAT_LINES:
		_free_label(_chat_lines.pop_front())
	if not chat_open:
		var t := create_tween()
		label.set_meta("tween", t)
		t.tween_interval(CHAT_FADE)
		t.tween_property(label, "modulate:a", 0.0, 1.0)


## Kill a label's pending tween before freeing it (avoids "target freed" warnings).
func _free_label(label: Node) -> void:
	if label.has_meta("tween"):
		var t: Tween = label.get_meta("tween")
		if t != null and t.is_valid():
			t.kill()
	label.queue_free()
