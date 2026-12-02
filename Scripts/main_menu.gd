extends Control
## Main menu: name, host (public / private), join (IP + port, room code),
## server browser for public games, optional world seed, settings, exit.
##
## Browser build: a browser tab cannot listen on a port, so HOST is hidden.
## The join address is pre-filled from the page address (if the website is
## served by the host's own PC, e.g. http://192.168.0.47:8080) or from a join
## link:  http://host:8080/?join=192.168.0.47&name=Bob  (add &autojoin=1 to
## join immediately).

signal host_requested
signal join_requested(ip: String, port: int)

var is_web := false
var _autojoin_lobby := false
var _joining_lobby := false
var _lobby_timer: Timer = null

@onready var host_dialog: Control = $HostDialog
@onready var lobby_list: ItemList = $Center/LobbyPanel/Box/List
@onready var lobby_status: Label = $Center/LobbyPanel/Box/Status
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
	$Center/HostButton.pressed.connect(_open_host_dialog)
	$Center/JoinRow/JoinButton.pressed.connect(_on_join)
	$Center/SettingsButton.pressed.connect(settings.show_panel)
	$Center/ExitButton.pressed.connect(func() -> void: get_tree().quit())
	status.text = ""
	_setup_host_dialog()
	_setup_lobby_browser()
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
	var autojoin := str(params.get("autojoin", ""))
	if autojoin == "1":
		_on_join.call_deferred()
	elif autojoin == "lobby":
		_autojoin_lobby = true          # join the first public game once the list arrives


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


## ---------------------------------------------------------------- hosting: public or private?
func _setup_host_dialog() -> void:
	var box := $HostDialog/Panel/Box
	box.get_node("PublicBtn").toggled.connect(_update_host_hint.bind(true))
	box.get_node("PrivateBtn").toggled.connect(_update_host_hint.bind(false))
	box.get_node("Buttons/Cancel").pressed.connect(func() -> void: host_dialog.hide())
	box.get_node("Buttons/Host").pressed.connect(_host_confirmed)
	_update_host_hint(false)


func _open_host_dialog() -> void:
	$HostDialog/Panel/Box/PrivateBtn.button_pressed = true   # private is the safe default
	host_dialog.show()


func _update_host_hint(is_public: bool) -> void:
	var hint: Label = $HostDialog/Panel/Box/Hint
	$HostDialog/Panel/Box/PublicBtn.text = ("[x]  " if is_public else "[  ]  ") + "PUBLIC   -   listed in the server browser, anyone can join"
	$HostDialog/Panel/Box/PrivateBtn.text = ("[x]  " if not is_public else "[  ]  ") + "PRIVATE   -   only people you invite (room code)"
	if is_public:
		hint.text = "Anyone who opens the server browser can see and join this game - no code needed.\nOn this PC that means people on your local network; for the whole world use tools/host_website_game.sh --tunnel --public."
	else:
		hint.text = "Players need the address shown in the menu and the room code that is generated for you."


func _host_confirmed() -> void:
	var is_public: bool = $HostDialog/Panel/Box/PublicBtn.button_pressed
	_apply_name()
	var seed_text := seed_edit.text.strip_edges()
	Network.world_seed = int(seed_text) if seed_text.is_valid_int() else 0
	Network.public_game = is_public
	Network.room_code = "" if is_public else Network.random_code()
	Network.join_code = ""
	Settings.save_settings()
	host_dialog.hide()
	host_requested.emit()


## ---------------------------------------------------------------- server browser
func _setup_lobby_browser() -> void:
	Network.lobbies_changed.connect(_refresh_lobby_list)
	lobby_list.item_activated.connect(_on_lobby_activated)
	$Center/LobbyPanel/Box/Header/Refresh.pressed.connect(func() -> void: Network.refresh_lobbies())
	_lobby_timer = Timer.new()
	_lobby_timer.wait_time = 15.0
	_lobby_timer.timeout.connect(func() -> void:
		if Network.lobby_status != "Loading...":
			Network.refresh_lobbies())
	add_child(_lobby_timer)
	_lobby_timer.start()
	Network.refresh_lobbies()


## Can this client reach the lobby at all? (https pages cannot open ws:// addresses)
func _lobby_joinable(lobby: Dictionary) -> bool:
	if not is_web or str(lobby.get("web_address", "")) != "":
		return true
	if _js("window.location.protocol") == "https:" and str(lobby.get("address", "")).begins_with("ws://"):
		return false
	return true


func _lobby_address(lobby: Dictionary) -> String:
	if is_web and str(lobby.get("web_address", "")) != "":
		return str(lobby.web_address)
	return str(lobby.get("address", ""))


func _refresh_lobby_list() -> void:
	lobby_list.clear()
	if Network.lobby_status == "Loading...":
		lobby_status.text = "Loading public games..."
	elif Network.lobby_status != "":
		lobby_status.text = Network.lobby_status + " (you can still join with an address)"
	var shown := 0
	var lan_only := 0
	for lobby in Network.lobbies:
		if not _lobby_joinable(lobby):
			# LAN game a browser tab cannot reach: still show it (greyed) so
			# friends on the network know a game exists - join via the app or
			# the host's website link.
			lan_only += 1
			lobby_list.add_item("%s    %d/%d players    Day %d    [LAN - app only]" % [
				str(lobby.get("name", "?")), int(lobby.get("players", 0)), int(lobby.get("max_players", 8)), int(lobby.get("day", 1))], null, false)
			var idx := lobby_list.item_count - 1
			lobby_list.set_item_disabled(idx, true)
			lobby_list.set_item_tooltip(idx, "This game runs on a local network and cannot be joined from a browser tab.\nJoin it with the desktop app, or open the website the host serves (tools/host_website_game.sh).")
			continue
		shown += 1
		var where := "Internet" if str(lobby.get("scope", "")) == "internet" else "LAN"
		lobby_list.add_item("%s    %d/%d players    Day %d    [%s]" % [
			str(lobby.get("name", "?")), int(lobby.get("players", 0)), int(lobby.get("max_players", 8)), int(lobby.get("day", 1)), where], null, false)
		lobby_list.set_item_metadata(lobby_list.item_count - 1, lobby)
		lobby_list.set_item_tooltip(lobby_list.item_count - 1, _lobby_address(lobby))
	if shown == 0 and Network.lobby_status == "":
		if lan_only > 0:
			lobby_list.add_item("(no joinable games here - the grey LAN games need the desktop app)", null, false)
			lobby_list.set_item_disabled(lobby_list.item_count - 1, true)
		else:
			lobby_list.add_item("(no public games right now - host one!)", null, false)
			lobby_list.set_item_disabled(0, true)
	lobby_status.text = "Double-click a game to join"
	if _autojoin_lobby and not _joining_lobby:
		for lobby in Network.lobbies:
			if _lobby_joinable(lobby):
				_autojoin_lobby = false
				_join_lobby.call_deferred(lobby)
				break


func _on_lobby_activated(index: int) -> void:
	var lobby = lobby_list.get_item_metadata(index)
	if typeof(lobby) == TYPE_DICTIONARY:
		_join_lobby(lobby)


func _join_lobby(lobby: Dictionary) -> void:
	_joining_lobby = true
	_apply_name()
	ip_edit.text = _lobby_address(lobby)
	code_edit.text = ""                      # public games need no code
	Network.join_code = ""
	status.text = "Joining %s ..." % str(lobby.get("name", "game"))
	join_requested.emit(ip_edit.text, Network.PORT)


func _on_join() -> void:
	_apply_name()
	Network.join_code = Network.clean_code(code_edit.text)
	Settings.last_ip = ip_edit.text.strip_edges()
	Settings.save_settings()
	var port := int(port_edit.text) if port_edit.text.strip_edges().is_valid_int() else Network.PORT
	if _web_join_is_blocked(ip_edit.text.strip_edges()):
		return
	join_requested.emit(ip_edit.text, port)


## Browser build: an https page can only open wss:// connections. A plain LAN
## game (ws://, or a bare IP that will be rewritten to wss://) can never be
## joined from there - explain instead of failing with a cryptic timeout.
func _web_join_is_blocked(address: String) -> bool:
	if not is_web or _js("window.location.protocol") != "https:":
		return false
	# already TLS, or another scheme join() will normalise: let it try
	if address.begins_with("wss://") or address.begins_with("https://"):
		return false
	if address.contains("://") and not address.begins_with("ws://"):
		return false
	var rest := address.substr(5) if address.begins_with("ws://") else address
	var target := rest.split(":")[0].split("/")[0]
	# a hostname (not an IP) is most likely a tunnel: wss on the default port works
	if target != "" and not Network.is_ipv4(target):
		return false
	# the page itself relays the game (the LAN website): same-origin wss works
	var page_host := _js("window.location.hostname")
	if target == page_host and Network.is_ipv4(target):
		return false
	show_status("Browsers can only join games over wss:// (a tunnel or the host's own website).\nThis looks like a local ws:// game - ask the host to share their website or\ntunnel link (tools/host_website_game.sh), or join from the desktop app.", true)
	return true


func show_status(text: String, is_error := true) -> void:
	status.text = text
	status.add_theme_color_override("font_color", Color(1.0, 0.5, 0.45) if is_error else Color(0.7, 0.95, 0.6))
