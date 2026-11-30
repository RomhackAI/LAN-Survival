extends Control
## In-game menu (Escape). Multiplayer games never pause, so this only covers
## the screen: resume, settings, leave game.

var world: Node2D

@onready var settings: Control = $SettingsPanel


func _ready() -> void:
	visible = false
	$Panel/Box/Resume.pressed.connect(close)
	$Panel/Box/Settings.pressed.connect(settings.show_panel)
	$Panel/Box/LeaveGame.pressed.connect(func() -> void: Network.stop())


func toggle() -> void:
	if visible:
		close()
	else:
		open()


func open() -> void:
	visible = true
	if world != null:
		world.inventory_ui.close()


func close() -> void:
	visible = false
	settings.hide_panel()
