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
	$Panel/Box/GameInfo/CopyInvite.pressed.connect(_copy_invite)


## Host only: show how people can join, and let the host copy an invite.
func invite_text() -> String:
	if Network.public_game:
		return "Join my LAN Survival game! (public - no code needed)\nAddress: %s" % Network.host_address()
	return "Join my LAN Survival game!\nAddress: %s\nRoom code: %s" % [Network.host_address(), Network.room_code]


func _copy_invite() -> void:
	DisplayServer.clipboard_set(invite_text())
	$Panel/Box/GameInfo/CopyInvite.text = "COPIED!"


func toggle() -> void:
	if visible:
		close()
	else:
		open()


func open() -> void:
	visible = true
	if world != null:
		world.inventory_ui.close()
	var info: Control = $Panel/Box/GameInfo
	info.visible = Network.is_server()
	if info.visible:
		var lines := "PUBLIC - listed in the server browser, anyone can join" if Network.public_game else "PRIVATE - only people with the room code can join"
		if Network.public_game and not Network.lobby_ok:
			lines += "\n(server browser unreachable - share the address instead)"
		if not Network.public_game:
			lines += "\nRoom code: %s" % Network.room_code
		lines += "\nAddress: %s" % Network.host_address()
		$Panel/Box/GameInfo/InfoLines.text = lines
		$Panel/Box/GameInfo/CopyInvite.text = "COPY INVITE"


func close() -> void:
	visible = false
	settings.hide_panel()
