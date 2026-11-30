extends Control
## Main menu: name, host, join (IP + port), optional world seed, settings, exit.
##
## Browser build: a browser tab cannot listen on a port, so HOST is hidden.
## The join address is pre-filled from the page address (if the website is
## served by the host's own PC, e.g. http://192.168.0.47:8080) or from a join
## link:  http://host:8080/?join=192.168.0.47&name=Bob  (add &autojoin=1 to
## join immediately).

signal host_requested
signal join_requested(ip: String, port: int)

var is_web := false

@onready var name_edit: LineEdit = $Center/NameEdit
@onready var ip_edit: LineEdit = $Center/JoinRow/IpEdit
@onready var port_edit: LineEdit = $Center/JoinRow/PortEdit
@onready var seed_edit: LineEdit = $Center/SeedRow/SeedEdit
@onready var code_edit: LineEdit = $Center/CodeRow/CodeEdit
@onready var status: Label = $Center/Status
@onready var settings: Control = $SettingsPanel


func _ready() -> void:
	is_web = OS.has_feature("web")
	name_edit.text = Settings.player_name
	ip_edit.text = Settings.last_ip
	port_edit.text = str(Network.PORT)
	seed_edit.text = ""
	$Center/HostButton.pressed.connect(_on_host)
	$Center/JoinRow/JoinButton.pressed.connect(_on_join)
	$Center/SettingsButton.pressed.connect(settings.show_panel)
	$Center/ExitButton.pressed.connect(func() -> void: get_tree().quit())
	status.text = ""
	if is_web:
		_setup_web()
	else:
		$IpInfo.text = "Your LAN IP:  %s      (friends join using this address, port %d)" % [Network.get_lan_ip(), Network.PORT]


func _setup_web() -> void:
	$Center/HostButton.visible = false
	$Center/SeedRow.visible = false
	$Center/ExitButton.visible = false
	$Center/Subtitle.text = "Browser edition - join a game hosted with the desktop app"
	$IpInfo.text = "Playing in the browser. Ask the host for the address shown in the bottom-left of their menu."
	var params := _url_params()
	var page_host := _js("window.location.hostname")
	if params.has("join"):
		ip_edit.text = str(params["join"])
	elif Network.is_ipv4(page_host) and not page_host.begins_with("127."):
		ip_edit.text = page_host          # served by tools/website_server.py on a LAN PC: that PC also relays the game
	if _js("window.location.protocol") == "https:" and ip_edit.text == page_host and not params.has("port"):
		port_edit.text = _js("window.location.port")   # the game is relayed on the page's port
	if not params.has("join") and ip_edit.text.strip_edges() in ["", "127.0.0.1"]:
		ip_edit.placeholder_text = "Game address from the host (e.g. wss://words-here.trycloudflare.com)"
	if params.has("name"):
		name_edit.text = Network.clean_name(str(params["name"]))
	if params.has("port"):
		port_edit.text = str(params["port"])
	if params.has("code"):
		code_edit.text = Network.clean_code(str(params["code"]))
	if str(params.get("autojoin", "")) == "1":
		_on_join.call_deferred()


func _js(code: String) -> String:
	return Network.web_eval(code)


func _url_params() -> Dictionary:
	var out := {}
	var search := _js("window.location.search")
	if search.begins_with("?"):
		search = search.substr(1)
	for pair in search.split("&"):
		if pair.is_empty():
			continue
		var kv := pair.split("=")
		out[kv[0]] = kv[1].uri_decode() if kv.size() > 1 else ""
	return out


func _apply_name() -> void:
	Settings.player_name = Network.clean_name(name_edit.text)
	Network.player_name = Settings.player_name
	name_edit.text = Settings.player_name


func _on_host() -> void:
	_apply_name()
	var seed_text := seed_edit.text.strip_edges()
	Network.world_seed = int(seed_text) if seed_text.is_valid_int() else 0
	Settings.save_settings()
	host_requested.emit()


func _on_join() -> void:
	_apply_name()
	Network.join_code = Network.clean_code(code_edit.text)
	Settings.last_ip = ip_edit.text.strip_edges()
	Settings.save_settings()
	var port := int(port_edit.text) if port_edit.text.strip_edges().is_valid_int() else Network.PORT
	join_requested.emit(ip_edit.text, port)


func show_status(text: String, is_error := true) -> void:
	status.text = text
	status.add_theme_color_override("font_color", Color(1.0, 0.5, 0.45) if is_error else Color(0.7, 0.95, 0.6))
