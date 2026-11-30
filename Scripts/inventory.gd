class_name Inventory
extends RefCounted
## A fixed-size slot container. Each slot is either null or {"id": String, "count": int}.
## Slots 0..7 are the hotbar. The host owns the authoritative inventory of every
## player; clients keep a mirror that the host re-sends whenever it changes.

var slots: Array = []


func _init(size: int = 32) -> void:
	slots.resize(size)
	for i in slots.size():
		slots[i] = null


func size() -> int:
	return slots.size()


func is_empty() -> bool:
	for s in slots:
		if s != null:
			return false
	return true


## Empty dictionary when the slot is empty.
func get_slot(i: int) -> Dictionary:
	if i < 0 or i >= slots.size() or slots[i] == null:
		return {}
	return slots[i]


func count_item(item: String) -> int:
	var total := 0
	for s in slots:
		if s != null and s.id == item:
			total += s.count
	return total


func has_all(cost: Dictionary) -> bool:
	for item in cost:
		if count_item(item) < int(cost[item]):
			return false
	return true


## How many of `item` could still fit into the inventory.
func free_space(item: String) -> int:
	var max_stack := Items.get_stack(item)
	var space := 0
	for s in slots:
		if s == null:
			space += max_stack
		elif s.id == item:
			space += max_stack - s.count
	return space


## Add items; returns how many did NOT fit.
func add(item: String, count: int) -> int:
	if count <= 0:
		return 0
	var max_stack := Items.get_stack(item)
	for s in slots:  # top up existing stacks first
		if count <= 0:
			break
		if s != null and s.id == item and s.count < max_stack:
			var take := mini(max_stack - s.count, count)
			s.count += take
			count -= take
	for i in slots.size():  # then use empty slots
		if count <= 0:
			break
		if slots[i] == null:
			var take := mini(max_stack, count)
			slots[i] = {"id": item, "count": take}
			count -= take
	return count


## Remove `count` of an item spread over all stacks. Fails (no change) if not enough.
func remove_item(item: String, count: int) -> bool:
	if count_item(item) < count:
		return false
	var left := count
	for i in slots.size():
		if left <= 0:
			break
		var s = slots[i]
		if s != null and s.id == item:
			var take := mini(s.count, left)
			s.count -= take
			left -= take
			if s.count <= 0:
				slots[i] = null
	return true


## Remove up to `count` from one slot, returns how many were removed.
func remove_at(i: int, count: int) -> int:
	if i < 0 or i >= slots.size() or slots[i] == null:
		return 0
	var take := mini(slots[i].count, count)
	slots[i].count -= take
	if slots[i].count <= 0:
		slots[i] = null
	return take


## Move / merge / swap the contents of two slots.
func move_or_swap(a: int, b: int) -> void:
	if a == b or a < 0 or b < 0 or a >= slots.size() or b >= slots.size():
		return
	transfer(slots, a, slots, b)


## Generic slot transfer used by the inventory and by chests (raw arrays of slot dicts).
static func transfer(src: Array, a: int, dst: Array, b: int) -> void:
	var sa = src[a]
	var sb = dst[b]
	if sa == null:
		return
	if src == dst and a == b:
		return
	if sb != null and sb.id == sa.id:  # merge stacks
		var max_stack := Items.get_stack(sa.id)
		var take := mini(max_stack - sb.count, sa.count)
		sb.count += take
		sa.count -= take
		if sa.count <= 0:
			src[a] = null
		return
	src[a] = sb
	dst[b] = sa


func clone() -> Inventory:
	var inv := Inventory.new(slots.size())
	for i in slots.size():
		inv.slots[i] = slots[i].duplicate() if slots[i] != null else null
	return inv


## Flat representation for the network: [] (empty) or [id, count] per slot.
func serialize() -> Array:
	var out := []
	for s in slots:
		out.append([s.id, s.count] if s != null else [])
	return out


func deserialize(arr: Array) -> void:
	for i in slots.size():
		if i < arr.size() and arr[i].size() == 2:
			slots[i] = {"id": str(arr[i][0]), "count": int(arr[i][1])}
			if slots[i].count <= 0:
				slots[i] = null
		else:
			slots[i] = null


static func from_array(arr: Array, size: int) -> Inventory:
	var inv := Inventory.new(size)
	inv.deserialize(arr)
	return inv
