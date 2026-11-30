extends Node2D
## Tiny health bar drawn above a player or enemy. Redraws itself every frame
## while the target is damaged (cheap: a couple of draw_rect calls).

var target: Node2D


func _process(_delta: float) -> void:
	if target != null:
		queue_redraw()


func _draw() -> void:
	if target == null:
		return
	var dead = target.get("dead")
	if dead == true or target.hp >= target.max_hp - 0.5:
		return
	var ratio: float = clampf(target.hp / target.max_hp, 0.0, 1.0)
	draw_rect(Rect2(-15, -1, 30, 6), Color(0, 0, 0, 0.65))
	draw_rect(Rect2(-14, 0, 28.0 * ratio, 4), Color(0.85, 0.2, 0.2) if ratio < 0.35 else Color(0.3, 0.8, 0.3))
