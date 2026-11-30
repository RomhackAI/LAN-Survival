extends Node
## Autoload "Sfx" - tiny sound-effect player with a voice pool.
## Sounds are positional: volume falls off with distance from the listener
## (the local player sets `listener_position` every frame).

const DIR := "res://Assets/Sfx/"
const VOICES := 16
const FULL_VOLUME_DIST := 220.0
const SILENT_DIST := 760.0

var listener_position := Vector2.ZERO
var enabled := true

var _streams: Dictionary = {}
var _players: Array = []
var _next := 0


func _ready() -> void:
	for i in VOICES:
		var p := AudioStreamPlayer.new()
		p.bus = "Master"
		add_child(p)
		_players.append(p)


## Stop every voice when the game closes so no playback objects outlive the tree.
func _exit_tree() -> void:
	for p in _players:
		if is_instance_valid(p):
			p.stop()


func play(sound: String, volume_db := 0.0, pitch_variation := 0.08) -> void:
	if not enabled:
		return
	if not _streams.has(sound):
		var path := DIR + sound + ".wav"
		if not ResourceLoader.exists(path):
			return
		_streams[sound] = load(path)
	var p: AudioStreamPlayer = _players[_next]
	_next = (_next + 1) % VOICES
	p.stream = _streams[sound]
	p.volume_db = volume_db
	p.pitch_scale = 1.0 + randf_range(-pitch_variation, pitch_variation)
	p.play()


## Play a sound that belongs to a world position, attenuated by distance.
func play_at(sound: String, pos: Vector2, volume_db := 0.0) -> void:
	var d := pos.distance_to(listener_position)
	if d >= SILENT_DIST:
		return
	if d <= FULL_VOLUME_DIST:
		play(sound, volume_db)
	else:
		var t := 1.0 - (d - FULL_VOLUME_DIST) / (SILENT_DIST - FULL_VOLUME_DIST)
		play(sound, volume_db + linear_to_db(maxf(0.05, t)))
