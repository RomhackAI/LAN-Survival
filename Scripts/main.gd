extends Node
## Entry point. Owns the main menu and the game world and reacts to
## connection events (host started, joined, failed, host left).
##
## Command line (useful for headless LAN tests, see tools/lan_test.sh):
##   godot --headless --path . ++ --host --name=Host --quit-after=12 --bot
##   godot --headless --path . ++ --join=192.168.1.50 --name=Bob --bot
##   --port=7777  --seed=1234  --shot=/tmp/out.png  --shot-delay=3

const WORLD := preload("res://Scenes/World.tscn")
const MENU := preload("res://UI/MainMenu.tscn")

var menu: Control
var world: Node2D


func _ready() -> void:
	# when the window is closed, let the host deregister from the server browser first
	get_tree().set_auto_accept_quit(false)
	Network.disconnected.connect(_on_disconnected)
	Network.connection_failed.connect(_on_connection_failed)
	var args := _parse_args()
	if args.has("host") or args.has("join") or args.has("join-lobby"):
		_start_from_cli(args)
	else:
		_show_menu("")
		_apply_test_timers(args)


func _parse_args() -> Dictionary:
	var out := {}
	for a in OS.get_cmdline_user_args():
		if not a.begins_with("--"):
			continue
		var key := a.substr(2)
		var value: Variant = true
		if key.contains("="):
			var parts := key.split("=")
			key = parts[0]
			value = "=".join(parts.slice(1))
		out[key] = value
	return out


func _start_from_cli(args: Dictionary) -> void:
	var name_arg: Variant = args.get("name", "Tester")
	var name_text := "Tester"
	if name_arg is String:
		name_text = name_arg
	Settings.player_name = Network.clean_name(name_text)
	Network.player_name = Settings.player_name
	Network.world_seed = int(str(args.seed)) if args.has("seed") else 0
	Network.test_bot = args.has("bot")
	Network.start_hour = float(str(args.get("time", 8.0)))
	Network.demo_mode = args.has("demo")
	Network.dedicated = args.has("dedicated") and args.has("host")
	var code := Network.clean_code(str(args.get("code", "")))
	Network.lobby_api = str(args.get("lobby", Network.LOBBY_API))
	if args.has("host"):
		Network.room_code = code          # host: players must send this code
		Network.public_game = args.has("public")          # --public: listed in the server browser, no code
		Network.public_address = str(args.get("address", ""))   # --address=wss://... (e.g. a tunnel)
		Network.web_address = str(args.get("web-address", ""))
	else:
		Network.join_code = code          # client: send it when joining
	var port := int(str(args.get("port", Network.PORT)))
	if args.has("join-lobby"):          # pick the first public game from the server browser
		_join_first_lobby(port)
		return
	if args.has("host"):
		if Network.host(port) != OK:
			print("[Main] could not host on port %d" % port)
			get_tree().quit(1)
			return
	else:
		if Network.join(str(args.join), port) != OK:
			print("[Main] could not start client")
			get_tree().quit(1)
			return
	_start_game()
	_apply_test_timers(args)


## --quit-after=S, --shot=path [--shot-delay=S] [--shot-inv] (testing / screenshots)
## --join-lobby: wait for the server browser, then join the first public game.
func _join_first_lobby(port: int) -> void:
	Network.refresh_lobbies()
	var deadline := Time.get_ticks_msec() + 15000
	while Network.lobbies.is_empty() and Network.lobby_status != "Server browser unreachable" and Time.get_ticks_msec() < deadline:
		await get_tree().process_frame
	if Network.lobbies.is_empty():
		print("[Main] no public game found in the server browser")
		get_tree().quit(1)
		return
	var lobby: Dictionary = Network.lobbies[0]
	print("[Main] joining public game '%s' at %s" % [lobby.get("name", "?"), lobby.get("address", "")])
	Network.join(str(lobby.get("address", "")), port)
	_start_game()
	_apply_test_timers(_parse_args())


func _apply_test_timers(args: Dictionary) -> void:
	if args.has("quit-after"):
		var seconds := float(str(args["quit-after"]))
		get_tree().create_timer(seconds).timeout.connect(func() -> void:
			print("[Main] quit-after reached")
			get_tree().quit())
	if args.has("kill-after"):   # testing: kill the local player after S seconds
		get_tree().create_timer(float(str(args["kill-after"]))).timeout.connect(func() -> void:
			if world != null and world.server:
				world._kill_player(1))
	if args.has("shot"):
		var delay := float(str(args.get("shot-delay", 2.5)))
		var flags := [args.has("shot-inv"), args.has("shot-chest"), args.has("shot-hostdialog"), args.has("shot-pause")]
		get_tree().create_timer(delay).timeout.connect(_screenshot.bind(str(args.shot), flags))


func _screenshot(path: String, flags: Array) -> void:
	if flags.size() > 2 and flags[2] and menu != null:
		menu.get_node("HostDialog").show()
		await get_tree().create_timer(0.3).timeout
	if flags.size() > 3 and flags[3] and world != null:
		world.pause_menu.open()
	if world != null:
		if flags.size() > 0 and flags[0]:
			world.inventory_ui.open()
		if flags.size() > 1 and flags[1] and world.server:
			for id in world.buildings:
				if world.buildings[id].type == "chest":
					world._open_chest(1, id)
					break
		await get_tree().process_frame
		await get_tree().process_frame
	var img := get_viewport().get_texture().get_image()
	img.save_png(path)
	print("[Main] screenshot saved to ", path)
	get_tree().quit()


func _notification(what: int) -> void:
	if what == NOTIFICATION_WM_CLOSE_REQUEST:
		Network.stop_lobby()
		await get_tree().create_timer(0.4).timeout
		get_tree().quit()


## ------------------------------------------------------------------ flow
func _start_game() -> void:
	if menu != null:
		menu.queue_free()
		menu = null
	world = WORLD.instantiate()
	world.name = "World"
	add_child(world)
	var args := _parse_args()
	if args.has("cam-yaw") and world.get("world3d") != null:
		world.world3d.cam_yaw = deg_to_rad(float(str(args["cam-yaw"])))
	if args.has("cam-pitch") and world.get("world3d") != null:
		world.world3d.cam_pitch = deg_to_rad(float(str(args["cam-pitch"])))


func _show_menu(reason: String) -> void:
	if world != null:
		world.queue_free()
		world = null
	menu = MENU.instantiate()
	add_child(menu)
	menu.theme = Settings.theme
	menu.host_requested.connect(_on_host)
	menu.join_requested.connect(_on_join)
	if not reason.is_empty():
		menu.show_status(reason)


func _on_host() -> void:
	if Network.host() != OK:
		menu.show_status("Could not start the server on port %d. Is another server running?" % Network.PORT)
		return
	_start_game()


func _on_join(ip: String, port: int) -> void:
	if Network.join(ip, port) != OK:
		menu.show_status("That address does not look right.")
		return
	menu.show_status("Connecting to %s:%d ..." % [ip, port], false)
	_start_game()


func _on_disconnected(reason: String) -> void:
	if world != null:
		_show_menu(reason)
	elif menu != null and not reason.is_empty():
		menu.show_status(reason)


func _on_connection_failed() -> void:
	_show_menu("Could not connect to the host. Check the IP address and that the host is running.")
