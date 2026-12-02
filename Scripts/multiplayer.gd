extends Node
## Autoload "Network" - LAN networking, the player registry and the chat relay.
##
## Transport: Godot's high-level multiplayer over WebSockets (TCP, port 7777).
## WebSockets are used because browsers cannot open UDP sockets - this way the
## desktop builds and the browser build all join the same host.
##
## The peer that hosts the game is peer id 1 and is the authoritative server
## for all game logic (see world.gd). Clients only send requests and render.
##
## Main menu:            host()  /  join(ip)
## Back to menu:         stop()
## Chat:                 send_chat(text)  ->  chat_received(name, text, color)

const PORT := 7777
const MAX_PLAYERS := 8
const SHIRT_COLORS := 8
const MAX_NAME_LENGTH := 14

signal connected_to_host                      # client: successfully joined
signal connection_failed                      # client: could not connect
signal disconnected(reason: String)           # we are no longer in a game
signal players_changed                        # players dict changed
signal peer_joined(peer: int)                 # server only
signal peer_left(peer: int)                   # server only
signal chat_received(sender_name: String, text: String, color: int)

var player_name := "Survivor"
var world_seed := 0                            # 0 = random; set by the host before host()
var test_bot := false                          # command line --bot: automated test pilot
var start_hour := 8.0                          # command line --time: starting time of day (host)
var demo_mode := false                         # command line --demo: give items + build a demo base (host)
var dedicated := false                         # command line --dedicated: host without playing (server only)
var room_code := ""                            # host: if set, clients must send this code to join
var join_code := ""                            # client: the code we send when joining

# ---- server browser (public games). Private games never contact this service.
const LOBBY_API := "https://lan-s.rhack.workers.dev/api/lobbies"
const BUILD_VERSION := 2
const LOBBY_HEARTBEAT := 15.0
signal lobbies_changed                         # client: Network.lobbies was refreshed
var lobby_api := LOBBY_API
var host_port := PORT                          # the port the server actually listens on
var public_game := false                       # host: listed in the server browser (no room code)
var public_address := ""                       # host: ws(s):// address players use ("" = ws://<LAN IP>:7777)
var web_address := ""                          # host: optional address for browser players (e.g. the LAN relay)
var lobby_day := 1                             # host: shown in the server browser (world keeps it up to date)
var lobby_ok := false                          # host: the registry accepted our last heartbeat
var lobbies: Array = []                        # client: public games from the registry
var lobby_status := ""                         # client: "" / "Loading..." / error text
var _lobby_id := ""
var _lobby_token := ""
var _lobby_heartbeat: Timer = null
var active := false
var players: Dictionary = {}                   # peer_id -> {"name": String, "color": int} (server owned, mirrored)
var _join_timer: Timer = null


func is_server() -> bool:
	return active and multiplayer.is_server()


func is_online() -> bool:
	return active


func get_my_id() -> int:
	return multiplayer.get_unique_id()


## ---------------------------------------------------------------- hosting
func host(port: int = PORT) -> Error:
	var peer := WebSocketMultiplayerPeer.new()
	peer.outbound_buffer_size = 1024 * 1024   # the world snapshot is ~50 KB
	peer.inbound_buffer_size = 1024 * 1024
	var err := peer.create_server(port)
	if err != OK:
		return err
	_connect_signals()
	multiplayer.multiplayer_peer = peer
	active = true
	host_port = port
	if world_seed == 0:
		world_seed = randi() % 1000000
	players = {} if dedicated else {1: {"name": player_name, "color": 0}}
	players_changed.emit()
	print("[NET] Hosting on port %d (WebSocket), seed %d%s" % [port, world_seed, ", dedicated server" if dedicated else ""])
	return OK


## `address` may be "192.168.1.50", "192.168.1.50:7777", "ws://192.168.1.50:7777"
## or "myhost.local".
func join(address: String, port: int = PORT) -> Error:
	var url := build_url(address, port)
	if OS.has_feature("web"):
		url = web_adjust_url(url, address.strip_edges())
	var peer := WebSocketMultiplayerPeer.new()
	peer.outbound_buffer_size = 1024 * 1024
	peer.inbound_buffer_size = 1024 * 1024
	var err := peer.create_client(url)
	if err != OK:
		return err
	_connect_signals()
	multiplayer.multiplayer_peer = peer
	active = true
	players.clear()
	_start_join_timer()
	print("[NET] Joining %s ..." % url)
	return OK


## Browser build: an https page may only open wss://, and when the site itself
## relays the game (tools/website_server.py) the game lives on the page's port.
func web_adjust_url(url: String, address: String) -> String:
	var scheme := web_eval("window.location.protocol")
	if not scheme.begins_with("https"):
		return url
	if url.begins_with("ws://"):
		url = "wss://" + url.substr(5)
	var page_host := web_eval("window.location.hostname")
	var bare_host := not address.contains("://") and address.count(":") == 0
	if bare_host and address == page_host and is_ipv4(address):
		# the LAN website relay: the game lives on the page's own port
		var page_port := web_eval("window.location.port")
		url = "wss://%s%s" % [address, ":" + page_port if page_port != "" else ""]
	elif bare_host and not is_ipv4(address):
		url = "wss://%s" % address      # a hostname (e.g. a Cloudflare tunnel): TLS on the default port
	return url


static func is_ipv4(s: String) -> bool:
	var parts := s.split(".")
	if parts.size() != 4:
		return false
	for p in parts:
		if not p.is_valid_int() or int(p) < 0 or int(p) > 255:
			return false
	return true


## Evaluate JavaScript in the browser page (returns "" outside web builds).
func web_eval(code: String) -> String:
	if not Engine.has_singleton("JavaScriptBridge"):
		return ""
	var result = Engine.get_singleton("JavaScriptBridge").eval(code, true)
	return str(result) if result != null else ""


static func build_url(address: String, port: int) -> String:
	var a := address.strip_edges()
	if a.is_empty():
		a = "127.0.0.1"
	if a.begins_with("ws://") or a.begins_with("wss://"):
		return a
	if a.begins_with("http://"):
		a = "ws://" + a.substr(7)
	elif a.begins_with("https://"):
		a = "wss://" + a.substr(8)
	if a.contains("://"):
		return a
	if a.count(":") == 1:                      # host:port given explicitly
		return "ws://%s" % a
	return "ws://%s:%d" % [a, port]


## Leave the game (host or client). Everyone goes back to the main menu.
func stop() -> void:
	stop_lobby()
	_reset()
	disconnected.emit("")


func _exit_tree() -> void:
	stop_lobby(true)   # the tree is going down: no frame left for an async request


func _connect_signals() -> void:
	if not multiplayer.peer_connected.is_connected(_on_peer_connected):
		multiplayer.peer_connected.connect(_on_peer_connected)
		multiplayer.peer_disconnected.connect(_on_peer_disconnected)
		multiplayer.connected_to_server.connect(_on_connected_to_server)
		multiplayer.connection_failed.connect(_on_connection_failed)
		multiplayer.server_disconnected.connect(_on_server_disconnected)


func _reset() -> void:
	active = false
	players.clear()
	# Deferred: never swap the peer in the middle of a multiplayer poll.
	_reset_peer.call_deferred()


func _reset_peer() -> void:
	if multiplayer.multiplayer_peer != null:
		multiplayer.multiplayer_peer.close()
	multiplayer.multiplayer_peer = OfflineMultiplayerPeer.new()


## ---------------------------------------------------------------- events
func _on_peer_connected(peer: int) -> void:
	if not is_server():
		return
	var slots := MAX_PLAYERS - (0 if dedicated else 1)
	if multiplayer.get_peers().size() > slots:
		print("[NET] Server is full, refusing peer %d" % peer)
		multiplayer.multiplayer_peer.disconnect_peer(peer)
		return
	print("[NET] Peer %d connected" % peer)
	peer_joined.emit(peer)


func _on_peer_disconnected(peer: int) -> void:
	if not is_server():
		return
	print("[NET] Peer %d disconnected" % peer)
	players.erase(peer)
	push_players()
	peer_left.emit(peer)


func _on_connected_to_server() -> void:
	_stop_join_timer()
	print("[NET] Connected to host as peer %d" % multiplayer.get_unique_id())
	connected_to_host.emit()


func _on_connection_failed() -> void:
	print("[NET] Connection failed")
	_stop_join_timer()
	_reset()
	connection_failed.emit()


func _on_server_disconnected() -> void:
	print("[NET] Host disconnected")
	_stop_join_timer()
	_reset()
	disconnected.emit("The host has left the game.")


## The host refused us (server full). Reason is shown in the main menu.
func reject_local(reason: String) -> void:
	print("[NET] Rejected: ", reason)
	_reset()
	disconnected.emit(reason)


func _start_join_timer() -> void:
	if _join_timer == null:
		_join_timer = Timer.new()
		_join_timer.one_shot = true
		_join_timer.timeout.connect(_on_join_timeout)
		add_child(_join_timer)
	_join_timer.start(10.0)


func _stop_join_timer() -> void:
	if _join_timer != null:
		_join_timer.stop()


func _on_join_timeout() -> void:
	if active and multiplayer.multiplayer_peer != null and multiplayer.multiplayer_peer.get_connection_status() == MultiplayerPeer.CONNECTION_CONNECTING:
		print("[NET] Join timed out")
		_reset()
		connection_failed.emit()


## ---------------------------------------------------------------- registry
## Server: assign the first unused shirt colour to a new player.
func assign_color() -> int:
	var used := {}
	for info in players.values():
		used[int(info.color)] = true
	for i in SHIRT_COLORS:
		if not used.has(i):
			return i
	return randi() % SHIRT_COLORS


## Server: broadcast the player registry to everyone (and apply it locally).
func push_players() -> void:
	sync_players.rpc(players)


@rpc("authority", "call_local", "reliable")
func sync_players(dict: Dictionary) -> void:
	players = dict
	players_changed.emit()


static func clean_name(n: String) -> String:
	n = n.strip_edges().substr(0, MAX_NAME_LENGTH)
	var filtered := ""
	for ch in n:
		if ch in "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 _-":
			filtered += ch
	if filtered.strip_edges().is_empty():
		filtered = "Survivor"
	return filtered


## Room codes: upper-case letters and digits only.
static func clean_code(c: String) -> String:
	var out := ""
	for ch in c.strip_edges().to_upper():
		if ch in "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789":
			out += ch
	return out.left(12)


## ---------------------------------------------------------------- server browser
## The host registers a public game and keeps it alive with a heartbeat; the
## registry drops it ~60 s after the last heartbeat. Clients fetch the list.
## (Registry: lobby.js on the Cloudflare Worker, see README.)

static func random_code(length: int = 5) -> String:
	var alphabet := "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
	var bytes := Crypto.new().generate_random_bytes(length)
	var out := ""
	for b in bytes:
		out += alphabet[b % alphabet.length()]
	return out


## Address players use to reach this host.
func host_address() -> String:
	if public_address != "":
		return public_address
	return build_url(get_lan_ip(), host_port)


## "internet" = reachable from anywhere (wss tunnel), "lan" = private network only.
func lobby_scope(address: String = "") -> String:
	var a := address if address != "" else host_address()
	a = a.substr(a.find("://") + 3)
	var host := a.split(":")[0]
	if is_ipv4(host):
		return "lan"
	return "internet"


## The /24 subnet of this machine's LAN address ("192.168.0") - used so that LAN
## games are only listed to people on the same network. "" when unknown.
func my_subnet() -> String:
	var ip := get_lan_ip()
	if not is_ipv4(ip):
		return ""
	var parts := ip.split(".")
	return "%s.%s.%s" % [parts[0], parts[1], parts[2]]


## Host: start listing this game (only if public).
func start_lobby() -> void:
	stop_lobby()
	if not public_game:
		return
	_lobby_id = random_hex(12)
	_lobby_token = random_hex(16)
	_lobby_heartbeat = Timer.new()
	_lobby_heartbeat.wait_time = LOBBY_HEARTBEAT
	_lobby_heartbeat.timeout.connect(register_lobby)
	add_child(_lobby_heartbeat)
	register_lobby()
	_lobby_heartbeat.start()


static func random_hex(n: int) -> String:
	return Crypto.new().generate_random_bytes(n).hex_encode()


func register_lobby() -> void:
	if _lobby_id == "":
		return
	var address := host_address()
	var body := {
		"id": _lobby_id, "token": _lobby_token, "name": "%s's game" % player_name,
		"address": address, "web_address": web_address, "scope": lobby_scope(address),
		"subnet": my_subnet(), "players": players.size(), "max_players": MAX_PLAYERS,
		"day": lobby_day, "version": BUILD_VERSION,
	}
	_http("POST", lobby_api, JSON.stringify(body), func(data: Variant) -> void:
		var ok := false
		var err := "no answer"
		if typeof(data) == TYPE_DICTIONARY:
			ok = bool(data.get("ok", false))
			err = str(data.get("error", "rejected"))
		if ok and not lobby_ok:
			print("[NET] Game listed in the server browser as '%s' (%s)" % [body.name, address])
		elif not ok and lobby_ok:
			print("[NET] Server browser rejected the heartbeat: ", err)
		elif not ok and not lobby_ok:
			local_message("Could not list this game in the server browser (%s). Sharing the address still works." % err)
		lobby_ok = ok)


## Host: remove our entry (best effort). `blocking` is used on shutdown, when no
## frame is left to finish an asynchronous request (waits at most ~2 s).
func stop_lobby(blocking := false) -> void:
	if _lobby_heartbeat != null:
		_lobby_heartbeat.queue_free()
		_lobby_heartbeat = null
	if _lobby_id == "":
		return
	var url := "%s/%s?token=%s" % [lobby_api, _lobby_id, _lobby_token]
	if blocking:
		_delete_blocking(url)
	else:
		_http("DELETE", url, "", func(_d: Variant) -> void: pass)
	_lobby_id = ""
	_lobby_token = ""
	lobby_ok = false


func _delete_blocking(url: String) -> void:
	var client := HTTPClient.new()
	var rest := url.substr(url.find("://") + 3)
	var tls := url.begins_with("https://")
	var host := rest.split("/")[0].split(":")[0]      # strip an explicit port (no IPv6 literals here)
	var port := 443 if tls else 80
	if rest.split("/")[0].count(":") == 1:
		port = int(rest.split("/")[0].split(":")[1])
	var path := rest.substr(rest.find("/"))
	if client.connect_to_host(host, port, TLSOptions.client() if tls else null) != OK:
		return
	var deadline := Time.get_ticks_msec() + 2000
	while client.get_status() == HTTPClient.STATUS_CONNECTING or client.get_status() == HTTPClient.STATUS_RESOLVING:
		client.poll()
		if Time.get_ticks_msec() > deadline:
			return
		OS.delay_msec(10)
	if client.get_status() != HTTPClient.STATUS_CONNECTED:
		return
	client.request(HTTPClient.METHOD_DELETE, path, PackedStringArray(["User-Agent: GodotEngine", "Accept: */*", "Connection: close"]))
	while client.get_status() == HTTPClient.STATUS_REQUESTING:
		client.poll()
		if Time.get_ticks_msec() > deadline:
			return
		OS.delay_msec(10)
	if client.get_status() == HTTPClient.STATUS_BODY:
		client.read_response_body_chunk()


## Client: fetch the public games visible to us.
func refresh_lobbies() -> void:
	var subnet := my_subnet()
	if subnet == "" and OS.has_feature("web"):
		var page_host := web_eval("window.location.hostname")
		if is_ipv4(page_host):
			var parts := page_host.split(".")
			subnet = "%s.%s.%s" % [parts[0], parts[1], parts[2]]
	var url := "%s?version=%d" % [lobby_api, BUILD_VERSION]
	if subnet != "":
		url += "&subnet=" + subnet
	elif OS.has_feature("web"):
		# A web page served from a domain cannot know its subnet; ask for LAN
		# games too so they are at least visible (marked as app-only in the UI).
		url += "&include_lan=1"
	lobby_status = "Loading..."
	lobbies_changed.emit()
	_http("GET", url, "", func(data: Variant) -> void:
		if typeof(data) == TYPE_DICTIONARY and data.get("ok", false):
			lobbies = data.get("lobbies", [])
			lobby_status = ""
		else:
			lobbies = []
			lobby_status = "Server browser unreachable"
		lobbies_changed.emit())


## Tiny HTTP helper: fires callback(parsed JSON or null) when the request ends.
func _http(method: String, url: String, body: String, callback: Callable) -> void:
	if not is_inside_tree():
		callback.call(null)
		return
	var req := HTTPRequest.new()
	req.timeout = 8.0
	add_child(req)
	var headers := PackedStringArray()
	if body != "":
		headers.append("Content-Type: application/json")
	var m := HTTPClient.METHOD_GET
	match method:
		"POST": m = HTTPClient.METHOD_POST
		"DELETE": m = HTTPClient.METHOD_DELETE
	var err := req.request(url, headers, m, body)
	if err != OK:
		callback.call(null)
		req.queue_free()
		return
	req.request_completed.connect(func(result: int, code: int, _hdr: PackedStringArray, data: PackedByteArray) -> void:
		var parsed: Variant = null
		if result == HTTPRequest.RESULT_SUCCESS and code == 200:
			var j := JSON.new()
			if j.parse(data.get_string_from_utf8()) == OK:
				parsed = j.data
		callback.call(parsed)
		req.queue_free())


## ---------------------------------------------------------------- chat
func send_chat(text: String) -> void:
	text = text.strip_edges().left(200)
	if text.is_empty():
		return
	if is_server():
		_dispatch_chat(1, text)
	else:
		rpc_chat.rpc_id(1, text)


## Server: system message (join / leave notices).
func send_system(text: String) -> void:
	if is_server():
		rpc_receive_chat.rpc(0, text)


## Local-only message (never leaves this machine).
func local_message(text: String) -> void:
	chat_received.emit("", text, -1)


@rpc("any_peer", "call_remote", "reliable")
func rpc_chat(text: String) -> void:
	if not is_server():
		return
	_dispatch_chat(multiplayer.get_remote_sender_id(), text)


func _dispatch_chat(sender: int, text: String) -> void:
	rpc_receive_chat.rpc(sender, text)


@rpc("authority", "call_local", "reliable")
func rpc_receive_chat(sender: int, text: String) -> void:
	var info: Dictionary = players.get(sender, {})
	chat_received.emit(info.get("name", ""), text, int(info.get("color", 0)))


## ---------------------------------------------------------------- helpers
## Best guess at this machine's LAN address (shown to the host in the menu).
## Skips loopback and virtual interfaces (docker, bridges, veth ...).
func get_lan_ip() -> String:
	var fallback := ""
	var candidates: Array[String] = []
	for iface in IP.get_local_interfaces():
		var name := str(iface.get("name", "")).to_lower()
		if name == "lo" or name.begins_with("docker") or name.begins_with("br-") or name.begins_with("veth") or name.begins_with("virbr"):
			continue
		for addr in iface.get("addresses", []):
			var a := str(addr)
			if a.count(".") != 3 or a.begins_with("127.") or a == "0.0.0.0":
				continue
			candidates.append(a)
			if a.begins_with("192.168.") and fallback == "":
				fallback = a
	for a in candidates:
		if a.begins_with("192.168."):
			return a
	for a in candidates:
		if a.begins_with("10."):
			return a
	if not candidates.is_empty():
		return candidates[0]
	return fallback if fallback != "" else "127.0.0.1"
