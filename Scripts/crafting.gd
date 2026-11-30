class_name Crafting
extends RefCounted
## Static helpers for recipe checks. The host calls craft() for real; the UI
## calls missing() / can_craft() to colour the recipe list.

## item -> how many are still needed.
static func missing(inv: Inventory, recipe: Dictionary) -> Dictionary:
	var miss := {}
	for item in recipe.cost:
		var need: int = int(recipe.cost[item])
		var have := inv.count_item(item)
		if have < need:
			miss[item] = need - have
	return miss


static func can_craft(inv: Inventory, recipe: Dictionary) -> bool:
	return missing(inv, recipe).is_empty()


## True if crafting would succeed *and* the result fits in the inventory.
static func has_room(inv: Inventory, recipe: Dictionary) -> bool:
	if not can_craft(inv, recipe):
		return false
	var sim := inv.clone()
	for item in recipe.cost:
		sim.remove_item(item, int(recipe.cost[item]))
	var amount := int(recipe.get("amount", 1))
	return sim.free_space(str(recipe.id)) >= amount


## Consumes the materials and adds the result. Returns false if the recipe
## can't be paid for or the result would not fit (nothing changes then).
static func craft(inv: Inventory, recipe: Dictionary) -> bool:
	if not has_room(inv, recipe):
		return false
	for item in recipe.cost:
		inv.remove_item(item, int(recipe.cost[item]))
	inv.add(str(recipe.id), int(recipe.get("amount", 1)))
	return true


static func cost_text(recipe: Dictionary, inv: Inventory) -> String:
	var parts: Array[String] = []
	for item in recipe.cost:
		var mark := "" if inv == null or inv.count_item(item) >= int(recipe.cost[item]) else "!"
		parts.append("%s%d %s" % [mark, int(recipe.cost[item]), Items.display_name(item)])
	return ", ".join(parts)
