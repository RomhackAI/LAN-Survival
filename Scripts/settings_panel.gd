extends Control
## Settings panel shared by the main menu and the in-game menu.
## Values live in the Settings autoload and are saved when the panel closes.

@onready var fullscreen: CheckButton = $Panel/Box/FullscreenRow/Fullscreen
@onready var volume: HSlider = $Panel/Box/VolumeRow/Volume
@onready var zoom: OptionButton = $Panel/Box/ZoomRow/Zoom


func _ready() -> void:
	visible = false
	zoom.clear()
	for z in [1.0, 1.5, 2.0]:
		zoom.add_item("%dx" % z)
	fullscreen.toggled.connect(func(on: bool) -> void:
		Settings.fullscreen = on
		Settings.apply_window())
	volume.value_changed.connect(func(v: float) -> void:
		Settings.master_volume = v
		Settings.apply_audio())
	zoom.item_selected.connect(func(i: int) -> void: Settings.camera_zoom = [1.0, 1.5, 2.0][i])
	$Panel/Box/Back.pressed.connect(hide_panel)


func show_panel() -> void:
	fullscreen.button_pressed = Settings.fullscreen
	volume.value = Settings.master_volume
	zoom.select([1.0, 1.5, 2.0].find(Settings.camera_zoom) if Settings.camera_zoom in [1.0, 1.5, 2.0] else 0)
	visible = true


func hide_panel() -> void:
	visible = false
	Settings.save_settings()
