extends Node
## Autoload "Settings" - user preferences persisted to user://settings.cfg
## (player name, volume, fullscreen, camera zoom, last used IP).

const PATH := "user://settings.cfg"

var player_name := "Survivor"
var master_volume := 0.8
var fullscreen := false
var camera_zoom := 1.0
var last_ip := "127.0.0.1"
var theme := Theme.new()


func _ready() -> void:
	_build_theme()
	load_settings()
	apply_audio()
	if DisplayServer.get_name() != "headless":
		apply_window()


func load_settings() -> void:
	var cfg := ConfigFile.new()
	if cfg.load(PATH) != OK:
		return
	player_name = cfg.get_value("player", "name", player_name)
	master_volume = cfg.get_value("audio", "master_volume", master_volume)
	fullscreen = cfg.get_value("display", "fullscreen", fullscreen)
	camera_zoom = cfg.get_value("display", "camera_zoom", camera_zoom)
	last_ip = cfg.get_value("network", "last_ip", last_ip)


func save_settings() -> void:
	var cfg := ConfigFile.new()
	cfg.set_value("player", "name", player_name)
	cfg.set_value("audio", "master_volume", master_volume)
	cfg.set_value("display", "fullscreen", fullscreen)
	cfg.set_value("display", "camera_zoom", camera_zoom)
	cfg.set_value("network", "last_ip", last_ip)
	cfg.save(PATH)


func apply_audio() -> void:
	AudioServer.set_bus_volume_db(0, linear_to_db(master_volume) if master_volume > 0.0 else -80.0)


func apply_window() -> void:
	if fullscreen:
		DisplayServer.window_set_mode(DisplayServer.WINDOW_MODE_FULLSCREEN)
	else:
		DisplayServer.window_set_mode(DisplayServer.WINDOW_MODE_WINDOWED)


## Shared dark UI theme used by every menu / panel in the game.
func _build_theme() -> void:
	theme.default_font_size = 15

	var panel := StyleBoxFlat.new()
	panel.bg_color = Color(0.09, 0.1, 0.14, 0.94)
	panel.border_color = Color(0.55, 0.6, 0.5, 1.0)
	panel.set_border_width_all(2)
	panel.set_corner_radius_all(4)
	panel.set_content_margin_all(12)
	theme.set_stylebox("panel", "PanelContainer", panel)
	theme.set_stylebox("panel", "Panel", panel)

	var btn := StyleBoxFlat.new()
	btn.bg_color = Color(0.18, 0.24, 0.2, 1.0)
	btn.border_color = Color(0.08, 0.1, 0.08, 1.0)
	btn.set_border_width_all(2)
	btn.set_corner_radius_all(3)
	btn.set_content_margin_all(10)
	btn.content_margin_left = 18
	btn.content_margin_right = 18
	var btn_hover := btn.duplicate()
	btn_hover.bg_color = Color(0.26, 0.36, 0.28, 1.0)
	btn_hover.border_color = Color(0.9, 0.85, 0.5, 1.0)
	var btn_pressed := btn.duplicate()
	btn_pressed.bg_color = Color(0.12, 0.18, 0.14, 1.0)
	var btn_disabled := btn.duplicate()
	btn_disabled.bg_color = Color(0.14, 0.14, 0.16, 1.0)
	btn_disabled.border_color = Color(0.1, 0.1, 0.1, 1.0)
	theme.set_stylebox("normal", "Button", btn)
	theme.set_stylebox("hover", "Button", btn_hover)
	theme.set_stylebox("pressed", "Button", btn_pressed)
	theme.set_stylebox("disabled", "Button", btn_disabled)
	theme.set_stylebox("focus", "Button", StyleBoxEmpty.new())
	theme.set_color("font_color", "Button", Color(0.95, 0.97, 0.9))
	theme.set_color("font_hover_color", "Button", Color(1, 1, 0.9))
	theme.set_color("font_pressed_color", "Button", Color(0.8, 0.9, 0.7))
	theme.set_color("font_disabled_color", "Button", Color(0.55, 0.55, 0.55))

	var line := StyleBoxFlat.new()
	line.bg_color = Color(0.06, 0.07, 0.09, 1.0)
	line.border_color = Color(0.45, 0.5, 0.45, 1.0)
	line.set_border_width_all(2)
	line.set_corner_radius_all(3)
	line.set_content_margin_all(8)
	var line_focus := line.duplicate()
	line_focus.border_color = Color(0.95, 0.9, 0.55, 1.0)
	theme.set_stylebox("normal", "LineEdit", line)
	theme.set_stylebox("focus", "LineEdit", line_focus)
	theme.set_color("font_color", "LineEdit", Color(0.95, 0.97, 0.9))

	theme.set_color("font_color", "Label", Color(0.95, 0.97, 0.9))
	theme.set_color("font_color", "CheckButton", Color(0.95, 0.97, 0.9))
	theme.set_color("font_color", "OptionButton", Color(0.95, 0.97, 0.9))
	theme.set_color("font_hover_color", "CheckButton", Color(1, 1, 0.9))
	theme.set_color("font_pressed_color", "CheckButton", Color(0.8, 0.9, 0.7))
