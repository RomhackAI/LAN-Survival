#!/usr/bin/env python3
"""A photo rig for visual work: boots the game in headless Firefox and takes reproducible
pictures of everything that can be looked at. Needs selenium + Firefox + geckodriver
(same as smoke_test.py).

    python3 tools/visual_probe.py <part> [args] [--out=DIR] [--page=websurvival.html] [--port=8951]

    atlas                 the block atlas, whole and in four magnified quarters
    blocks [distance]     every cube block in walls (8.5 blocks off by default), a close-up of
                          the everyday blocks and the ores, the same wall from far off
    terrain [seed ...]    the landscape round the spawn of each seed (default 4242 777 1), by day
    mobs [a,b,c ...]      mobs in rows facing the camera (default: every species, in groups)
    player                the player model from the front, side and back, and its skin
    structures [t ...]    generated structures (default: village igloo pillager_outpost
                          ruined_portal; desert_pyramid and desert_well need a wider search),
                          and village close-ups (porch, loft, pen)
    ui                    the title, the HUD, and every screen
    sky                   dawn, noon, dusk, night, rain, storm, snow, underground, under water

Pictures go to --out (default /tmp/opencode/shots/<part>_*.png). Under the software renderer a
plain screenshot can be several frames stale, so every picture is preceded by a forced catch-up.

Several people or agents can work at the same time: give each run its own --port.

The parts can be imported as well:
    from visual_probe import boot, JS, snap, cam, arena, quiet, no_hand, set_time
"""
import argparse
import base64
import io
import json
import os
import sys
import threading
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import smoke_test as st  # noqa: E402

from PIL import Image  # noqa: E402

DEFAULT_OUT = '/tmp/opencode/shots'


# ------------------------------------------------------------------ talking to the game
class JS:
    def __init__(self, d):
        self.d = d

    def __call__(self, script):
        if script.lstrip().startswith('('):
            script = 'return ' + script
        return self.d.execute_script(script)

    def errors(self):
        try:
            return self.d.execute_script("return window.__errors || [];")
        except Exception as e:
            return ['driver: ' + str(e)]


def ensure_server():
    if not getattr(st, '_served', False):
        threading.Thread(target=st.serve, daemon=True).start()
        time.sleep(0.6)
        st._served = True


def load(page='', port=None, size=(1280, 800)):
    """A browser on the title screen. st.PORT is set from `port` before the server starts."""
    if port:
        st.PORT = int(port)
    ensure_server()
    d = st.make_driver()
    d.set_script_timeout(300)
    d.get(f"http://127.0.0.1:{st.PORT}/{page}")
    time.sleep(2.0)
    d.set_window_size(size[0], size[1])
    time.sleep(0.5)
    return d


def boot(seed=4242, mode='creative', page='', extra=0.6, port=None, size=(1280, 800), **kw):
    """A browser with a world running."""
    d = load(page, port, size)
    opts = dict(name='Probe', seed=seed, mode=mode)
    opts.update(kw)
    d.execute_script(f"game.startWorld({json.dumps(opts)})")
    deadline = time.time() + 90
    state = None
    while time.time() < deadline:
        state = d.execute_script("return game ? game.state : 'nogame'")
        if state == 'playing':
            break
        time.sleep(0.3)
    if state != 'playing':
        d.quit()
        raise RuntimeError('world did not start: ' + str(state))
    time.sleep(1.0 + extra)
    return d


def drain(d, x=None, z=None, seconds=25):
    """Step the game until the nine chunks round a point have remeshed (the world rebuilds chunk
    meshes on a per-frame budget; a picture taken before that is finished shows blocks that are
    gone and misses blocks that are there). Defaults to where the player - and so the camera -
    stands. Returns how many of the nine are still waiting (0 when done)."""
    if x is None:
        x, z = d.execute_script("return [game.player.pos.x, game.player.pos.z];")
    t0 = time.time()
    n = None
    while time.time() - t0 < seconds:
        n = d.execute_script("""(function(c){ for (let i = 0; i < 6; i++) game._loop(0.05);
            const w = game.world; let left = 0; const bx = Math.floor(c[0]) >> 4, bz = Math.floor(c[1]) >> 4;
            for (let cx = bx - 1; cx <= bx + 1; cx++) for (let cz = bz - 1; cz <= bz + 1; cz++) {
                const k = ckey(cx, cz), ch = w.chunks.get(k);
                if (!ch || !ch.meshed || w.dirtySet.has(k)) left++;
            }
            return left; })(__C__)""".replace('__C__', json.dumps([x, z])))
        if not n:
            return 0
        time.sleep(0.05)
    return n


def snap(d, path, settle=0.4, hush=True):
    """Let the world finish what the probe built, clear toasts and the selection wireframe
    (unless hush=False), force a frame, then capture."""
    left = drain(d)
    if left:
        print('   (note: %d of the 9 chunks round the camera still waiting to be remeshed)' % left)
    if hush:
        quiet(d)
    d.execute_script("game.renderFrame(0.016); return 1;")
    time.sleep(settle)
    d.save_screenshot(path)
    print('shot', path)


def shot(d, path, settle=0.5):
    """Capture a DOM screen (inventory, title...) without touching the game."""
    time.sleep(settle)
    d.save_screenshot(path)
    print('shot', path)


def quiet(d):
    """No selection wireframe under the crosshair, and no toasts on the screen."""
    d.execute_script("""(function(){
        const g = game;
        if (!g.__probeQuiet) { const o = g.rayBlock; g.rayBlock = function(f) { return (this.__noSel && !f) ? null : o.call(this, f); }; g.__probeQuiet = true; }
        g.__noSel = true;
        for (const id of ['advToast', 'toast', 'clickHint']) { const e = document.getElementById(id); if (e) e.classList.remove('shown'); }
        return 1; })()""")


def no_hand(d):
    """Hide the first-person hand or held item (the game does not switch it back by itself)."""
    d.execute_script("game.heldGroup.children.forEach(c => c.visible = false); return 1;")


def cam(d, p, t, fly=True, mode='creative', hand=False, hud=False, sel=None, pitch=0.0):
    """Stand (or hover) the player with the feet at p and look at t. sel picks the hotbar slot."""
    d.execute_script("""(function(cfg){ const g = game, p = g.player;
        p.setGameMode(cfg.mode); p.flying = cfg.fly; p.hp = 20; p.hunger = 20; p.dead = false; g._deathHandled = false;
        if (cfg.sel !== null) p.selected = cfg.sel;
        p.body.pos = { x: cfg.p[0], y: cfg.p[1], z: cfg.p[2] }; p.body.vel = { x: 0, y: 0, z: 0 }; p.fallStart = null;
        const e = p.eye(), dx = cfg.t[0] - e.x, dy = cfg.t[1] - e.y, dz = cfg.t[2] - e.z;
        p.yaw = Math.atan2(-dx, -dz); p.pitch = Math.atan2(dy, Math.hypot(dx, dz)) + cfg.pitch;
        g.cameraMode = 0; g.updateCamera(0.016); UI.showHUD(cfg.hud);
        if (!cfg.hand) g.heldGroup.children.forEach(c => c.visible = false);
        return 1; })(__CFG__)""".replace('__CFG__', json.dumps(dict(p=p, t=t, fly=fly, mode=mode, hand=hand, hud=hud, sel=sel, pitch=pitch))))


def set_time(d, t, wait=0.6):
    d.execute_script("game.world.time = %f; game.daynight.time = 0; return 1;" % t)
    time.sleep(wait)


def arena(d, dx=40, dz=30, floor=None):
    """Clear the air over a 29 by 29 square near the spawn (chunks streamed already) and leave
    nothing moving there. Blocks are written with window.__set(x, y, z, name, meta), x and z
    relative to the square's centre. Returns (x0, z0). floor: a block name to lay at y = 59."""
    r = JS(d)("""(function(cfg){
        const g = game, p = g.player, w = g.world;
        const x0 = Math.floor(p.pos.x) + cfg.dx, z0 = Math.floor(p.pos.z) + cfg.dz;
        for (let cx = -1; cx <= 1; cx++) for (let cz = -1; cz <= 1; cz++) w.ensureChunk((x0 >> 4) + cx, (z0 >> 4) + cz);
        if (!w.readyAround(x0 + 0.5, z0 + 0.5)) return 'not ready';
        UI.close(); g.state = 'playing'; g.mobs.spawnTimer = 1e9; g.mobs.initialPopulate = () => {};
        g.mobs.mobs.forEach(m => m.dead = true);
        for (const t in MOB_DEFS) MOB_DEFS[t].burns = false;            // no daylight burning in photographs
        // cleared from the top down: sand and gravel that lose their support start to fall, and would
        // settle again on whatever is built underneath them before the game next ticks
        for (let x = -14; x <= 14; x++) for (let z = -14; z <= 14; z++) for (let y = WORLD_H - 1; y >= 58; y--) w.setBlock(x0 + x, y, z0 + z, 0, { save: false });
        if (cfg.floor) for (let x = -14; x <= 14; x++) for (let z = -14; z <= 14; z++) w.setBlock(x0 + x, 59, z0 + z, blkId(cfg.floor), { save: false });
        window.__x0 = x0; window.__z0 = z0;
        window.__set = (x, y, z, name, meta) => w.setBlock(x0 + x, y, z0 + z, typeof name === 'number' ? name : blkId(name), { save: false, meta: meta || undefined, noNeighbor: true });
        window.__name = (x, y, z) => B.list[w.getBlock(x0 + x, y, z0 + z)].name;
        return [x0, z0];
    })(__CFG__)""".replace('__CFG__', json.dumps(dict(dx=dx, dz=dz, floor=floor))))
    if r == 'not ready' or not isinstance(r, list):
        raise RuntimeError('arena chunks not ready: %r' % (r,))
    return r


def wait_ready(d, x, z, seconds=15):
    t0 = time.time()
    while time.time() - t0 < seconds:
        if d.execute_script("return game.world.readyAround(%f, %f)" % (x, z)):
            return True
        time.sleep(0.25)
    return False


def finish(d, js):
    errs = js.errors()
    if errs:
        print('JS ERRORS:', errs)
    d.quit()
    return not errs


# ------------------------------------------------------------------ parts
def part_atlas(a):
    d = load(a.page, a.port, (900, 600))
    try:
        url = d.execute_script("return atlasCanvas.toDataURL('image/png')")
        im = Image.open(io.BytesIO(base64.b64decode(url.split(',')[1]))).convert('RGBA')
        bg = Image.new('RGBA', im.size, (40, 40, 48, 255))
        bg.alpha_composite(im)
        S = 6
        for q, (x0, y0) in enumerate([(0, 0), (128, 0), (0, 128), (128, 128)]):
            bg.crop((x0, y0, x0 + 128, y0 + 128)).resize((128 * S, 128 * S), Image.NEAREST).convert('RGB').save(f'{a.out}/atlas_q{q}.png')
            print('shot', f'{a.out}/atlas_q{q}.png')
        bg.resize((im.size[0] * 3, im.size[1] * 3), Image.NEAREST).convert('RGB').save(f'{a.out}/atlas_full.png')
        print('shot', f'{a.out}/atlas_full.png')
        return True
    finally:
        d.quit()


def part_blocks(a):
    dist = float(a.args[0]) if a.args else 8.5
    d = boot(a.seed, port=a.port, page=a.page)
    js = JS(d)
    try:
        n = js("""(function(){
            const g = game, p = g.player, w = g.world;
            p.setGameMode('creative');
            const x0 = Math.floor(p.pos.x) + 40, z0 = Math.floor(p.pos.z) + 30;
            for (let cx = -1; cx <= 1; cx++) for (let cz = -1; cz <= 1; cz++) w.ensureChunk((x0 >> 4) + cx, (z0 >> 4) + cz);
            window.__x0 = x0; window.__z0 = z0;
            window.__cubes = B.list.filter(b => b && b.id && b.shape === 'cube').map(b => b.name);
            window.__wall = (names, cols, dist) => {
                const rows = Math.ceil(names.length / cols), wy = 61;
                for (let x = -14; x <= 14; x++) for (let z = -10; z <= 3; z++) for (let y = 74; y >= 58; y--) w.setBlock(x0 + x, y, z0 + z, 0, { save: false });   // top down
                names.forEach((nm, i) => {
                    const cx = i % cols, cy = wy + (rows - 1 - (i / cols | 0)), id = blkId(nm);
                    w.setBlock(x0 + cx - (cols >> 1), cy, z0 - 6, id, { save: false });
                });
                const midX = x0 + (cols - 1) / 2 - (cols >> 1), eyeY = wy + (rows - 1) / 2 + 1.2, cz = z0 - 6 + dist;
                const feet = Math.floor(eyeY - 1.62 + 0.5);
                for (let y = 58; y < feet; y++) w.setBlock(Math.floor(midX), y, Math.floor(cz), blkId('stone'), { save: false });
                p.body.pos = { x: midX, y: feet + 0.01, z: cz }; p.body.vel = { x: 0, y: 0, z: 0 }; p.flying = false;
                p.yaw = 0; p.pitch = rows > 5 ? 0 : -0.1; g.cameraMode = 0; g.updateCamera(0.016); UI.showHUD(false);
                return rows;
            };
            return window.__cubes.length; })()""")
        print('cube blocks:', n)
        quiet(d)
        set_time(d, 0.25)
        cubes = js("return window.__cubes")
        pages = [cubes[i:i + 128] for i in range(0, n, 128)]
        for i, names in enumerate(pages):
            js("return window.__wall(%s, 16, %f)" % (json.dumps(names), dist))
            time.sleep(1.4); no_hand(d)
            snap(d, f'{a.out}/blocks_page{i}.png')
        key = ['grass', 'dirt', 'stone', 'cobble', 'stone_bricks', 'sand', 'gravel', 'sandstone', 'log_oak', 'planks', 'leaves_oak', 'snow_block',
               'coal_ore', 'iron_ore', 'copper_ore', 'gold_ore', 'redstone_ore', 'lapis_ore', 'diamond_ore', 'emerald_ore', 'deepslate', 'deepslate_coal_ore', 'deepslate_iron_ore', 'deepslate_diamond_ore',
               'bricks', 'iron_block', 'gold_block', 'diamond_block', 'obsidian', 'bedrock', 'glowstone', 'pumpkin', 'wool_0', 'wool_14', 'tuff', 'mossy']
        key = [k for k in key if k in cubes]
        js("return window.__wall(%s, 6, 7.2)" % json.dumps(key))
        time.sleep(1.4); no_hand(d)
        snap(d, f'{a.out}/blocks_key.png')
        js("return window.__wall(%s, 16, 34)" % json.dumps(cubes[:48]))
        time.sleep(1.2); no_hand(d)
        snap(d, f'{a.out}/blocks_far.png')
        return terrain(d, a, js)
    finally:
        d.quit()


def terrain(d, a, js):
    """Landscape over the spawn of the running world (seed a.seed): from the air and from the ground."""
    set_time(d, 0.25)
    info = js("""(function(){ const p = game.player; const x = Math.floor(p.pos.x) + 0.5, z = Math.floor(p.pos.z) + 0.5, y = Math.floor(p.pos.y);
        return { x, z, y }; })()""")
    x, z, y = info['x'], info['z'], info['y']
    cam(d, [x, y + 26, z + 30], [x, y + 2, z - 6], fly=True, hand=False, hud=False)
    time.sleep(1.2)
    snap(d, f'{a.out}/terrain_{a.seed}_air.png')
    cam(d, [x, y + 0.01, z], [x - 10, y + 3.5, z - 16], fly=False, mode='survival', hand=False, hud=True)
    time.sleep(4.0)                                     # the wake-up toast is allowed to pass
    snap(d, f'{a.out}/terrain_{a.seed}_ground.png', hush=False)
    return True


def part_terrain(a):
    seeds = [int(s) for s in a.args] or [4242, 777, 1]
    ok = True
    for seed in seeds:
        d = boot(seed, port=a.port, page=a.page)
        try:
            quiet(d)
            ok = terrain(d, argparse.Namespace(out=a.out, seed=seed), JS(d)) and ok
            print('errors', JS(d).errors())
        finally:
            d.quit()
    return ok


DEFAULT_GROUPS = [['villager', 'iron_golem', 'pillager', 'zombie'], ['skeleton', 'creeper', 'spider', 'cave_spider'],
                  ['cow', 'pig', 'sheep', 'chicken'], ['wolf', 'rabbit', 'bat', 'slime'], ['enderman', 'squid']]


def part_mobs(a):
    groups = [g.split(',') for g in a.args] or DEFAULT_GROUPS
    d = boot(a.seed, port=a.port, page=a.page)
    js = JS(d)
    try:
        quiet(d)
        set_time(d, 0.25)
        arena(d)
        js("""(function(){
            const g = game, p = g.player, w = g.world, x0 = window.__x0, z0 = window.__z0;
            for (let x = -14; x <= 14; x++) for (let z = -8; z <= 20; z++) w.setBlock(x0 + x, 59, z0 + z, blkId('snow_block'), { save: false });
            for (let x = -14; x <= 14; x++) for (let y = 61; y <= 68; y++) w.setBlock(x0 + x, y, z0 - 6, blkId('stone_bricks'), { save: false });   // a wall behind: dark mobs against the sky
            p.setGameMode('creative');
            window.__place = (types) => {
                g.mobs.mobs.filter((m) => m.__photo).forEach((m) => { m.dead = true; });
                window.__photo = [];
                types.forEach((t, i) => {
                    const m = g.mobs.spawn(t, x0 + 0.5 + (i - (types.length - 1) / 2) * 1.6, 60.01, z0 + 0.5);
                    m.wanderTimer = m.fleeT = 1e9; m.wander = null; m.eggTimer = 1e9; m.__photo = true; window.__photo.push(m);
                });
                return window.__photo.map(m => m.type);
            };
            return 1; })()""")
        for gi, types in enumerate(groups):
            got = js("return window.__place(%s)" % json.dumps(types))
            if not got:
                print('no mobs for', types)
                continue
            # stand them in a row where they were put, facing the camera, and freeze them there
            time.sleep(0.5)
            js("""window.__photo.forEach((m, i) => {
                m.update = () => {}; m.body.pos = { x: window.__x0 + 0.5 + (i - (window.__photo.length - 1) / 2) * 1.6, y: 60.01, z: window.__z0 + 0.5 };
                m.group.position.set(m.body.pos.x, 60.01, m.body.pos.z); m.group.rotation.y = Math.PI; m.group.scale.setScalar(m.def.scale || 1); });""")
            n = len(got)
            tall = js("return window.__photo.some(m => m.def.h > 2.3)")
            dist = max(3.6, n * 1.6 * 0.56)
            x0, z0 = js("return [window.__x0, window.__z0]")
            cam(d, [x0 + 0.5, (62.3 if tall else 61.45), z0 + 0.5 + dist], [x0 + 0.5, 61.3, z0 + 0.5], fly=False, hand=False, hud=False)
            time.sleep(0.9)
            snap(d, f'{a.out}/mobs_{gi}.png')
            # and a close-up of the faces
            cam(d, [x0 + 0.5, 61.75, z0 + 0.5 + max(2.4, n * 1.6 * 0.5)], [x0 + 0.5, 61.6, z0 + 0.5], fly=False, hand=False, hud=False)
            time.sleep(0.5)
            snap(d, f'{a.out}/mobs_{gi}_close.png')
        return finish(d, js)
    finally:
        d.quit()


def part_player(a):
    """The player model on a plain floor (front, side, back, three-quarter), its skin, and the
    first-person hand with what it can hold."""
    d = boot(a.seed, port=a.port, page=a.page)
    js = JS(d)
    try:
        quiet(d)
        set_time(d, 0.25)
        x0, z0 = arena(d, floor='stone')
        time.sleep(0.8)
        info = js("""(function(){ const g = game, p = g.player, out = {};
            const add = (k, m) => { out[k] = m.material && m.material.map ? m.material.map.image.toDataURL('image/png') : null; };
            const parts = g.playerModelParts;
            add('head', parts.head); add('arm', parts.arms[0]); add('leg', parts.legs[0]);
            const body = g.playerModel.children.find(o => o !== parts.head && !parts.arms.includes(o) && !parts.legs.includes(o));
            if (body) add('body', body);
            return out; })()""")
        tiles = []
        for k in ('head', 'body', 'arm', 'leg'):
            if info.get(k):
                tiles.append(Image.open(io.BytesIO(base64.b64decode(info[k].split(',')[1]))).convert('RGB'))
        if tiles:
            S = 10
            W = sum(t.size[0] for t in tiles) + 10 * (len(tiles) - 1)
            H = max(t.size[1] for t in tiles)
            sheet = Image.new('RGB', (W, H), (40, 40, 48))
            x = 0
            for t in tiles:
                sheet.paste(t, (x, 0))
                x += t.size[0] + 10
            sheet.resize((sheet.size[0] * S, sheet.size[1] * S), Image.NEAREST).save(f'{a.out}/player_skin.png')
            print('shot', f'{a.out}/player_skin.png')
        # The game keeps rendering as usual; a hook just in front of each render places the model (in
        # first person the game leaves it where it was last seen) and the camera where the picture
        # needs them.
        js("""(function(){ const g = game;
            if (!g.__plainRender) {
                g.__plainRender = g.renderFrame.bind(g);
                g.renderFrame = (dt) => {
                    const v = window.__view;
                    if (v) {
                        const m = g.playerModel;
                        m.position.set(v.p[0], v.p[1], v.p[2]); m.rotation.set(0, v.turn || 0, 0); m.visible = true; g.heldGroup.visible = false;
                        for (const part of [...g.playerModelParts.legs, ...g.playerModelParts.arms, g.playerModelParts.head]) part.rotation.set(0, 0, 0);
                        g.camera.position.set(v.p[0] + v.o[0], v.p[1] + v.h, v.p[2] + v.o[1]); g.camera.lookAt(v.p[0], v.p[1] + v.at, v.p[2]);
                        const fov = v.close ? 30 : 42;          // the whole figure, or just the face
                        if (g.camera.fov !== fov) { g.camera.fov = fov; g.camera.updateProjectionMatrix(); }
                    }
                    g.__plainRender(dt);
                };
            }
            return 1; })()""")
        # the model faces -z; a camera on the -z side sees its front. The player stands there too:
        # the world streams its chunks round the player, not round wherever the camera is put.
        P = [x0 + 0.5, 60.01, z0 + 0.5]
        cam(d, P, [P[0], 61.0, P[2] - 5], fly=False, hand=False, hud=False)
        time.sleep(1.2)
        for name, o, at, h, turn, close in (('front', (0, -3.6), 1.0, 1.05, 0, False), ('side', (3.6, 0), 1.0, 1.05, 0, False), ('back', (0, 3.6), 1.0, 1.05, 0, False),
                                          ('threequarter', (-2.7, -2.7), 1.0, 1.35, 0.5, False), ('face', (0, -1.5), 1.66, 1.62, 0, True)):
            js("window.__view = %s; return 1;" % json.dumps(dict(p=P, o=o, at=at, h=h, turn=turn, close=close)))
            time.sleep(0.9)
            snap(d, f'{a.out}/player_{name}.png')
        js("window.__view = null; return 1;")
        # the first-person hand, empty and holding each kind of thing, looking over the village
        v = js("(function(){ const v = game.world.gen.villagesNear(game.player.pos.x, game.player.pos.z, 300)[0]; return v ? [v.cx, v.cz, v.level] : null; })()")
        cx, cz, L = v
        cam(d, [cx + 9.5, L + 1.01, cz + 13.5], [cx, L + 3, cz], fly=False, mode='survival', hand=True, hud=False)
        js("""(function(){ const p = game.player; p.inv.clear();
            p.inv.set(0, { id: 'stone_pickaxe', count: 1, dur: 97 }); p.inv.set(1, { id: 'iron_sword', count: 1, dur: 250 }); p.inv.set(2, { id: 'torch', count: 12, dur: 0 });
            p.inv.set(3, { id: 'cobble', count: 40, dur: 0 }); p.inv.set(4, { id: 'bread', count: 5, dur: 0 }); p.inv.set(5, { id: 'bow', count: 1, dur: 120 });
            return 1; })()""")
        for i, label in enumerate(('pickaxe', 'sword', 'torch', 'blocks', 'food', 'bow', 'hand')):
            js("game.player.selected = %d; game.heldGroup.children.forEach(c => c.visible = true); return 1;" % (i if i < 6 else 8))
            time.sleep(0.7)
            snap(d, f'{a.out}/player_held_{label}.png')
        return finish(d, js)
    finally:
        d.quit()


def part_structures(a):
    from structure_test import HELPERS
    types = a.args or ['village', 'igloo', 'pillager_outpost', 'ruined_portal']
    d = boot(a.seed, port=a.port, page=a.page, mode='survival')
    d.execute_script(HELPERS)
    js = JS(d)
    try:
        quiet(d)
        js("""(function(){ const g = game; g.player.setGameMode('creative'); g.mobs.spawnTimer = 1e9; UI.close(); g.state = 'playing';
            window.__day = () => { g.world.time = 0.25; g.daynight.time = 0; }; window.__day(); return 1; })()""")
        for t in types:
            info = js("""(function(t){
                const g = game, w = g.world, gen = w.gen, p = g.player, out = { type: t };
                let s = null;
                if (t === 'village') {
                    let bd = 1e9;
                    for (let rx = -5; rx <= 5; rx++) for (let rz = -5; rz <= 5; rz++) { const v = gen.getVillage(rx, rz); if (!v) continue; const dd = Math.hypot(v.cx - p.pos.x, v.cz - p.pos.z); if (dd < bd) { bd = dd; s = v; } }
                    window.__v = s;
                } else s = __T.nearest(t, null, Math.floor(p.pos.x), Math.floor(p.pos.z), 14, 2);
                if (!s) { out.missing = true; return out; }
                if (t !== 'village') s.found = true;                       // no discovery toast
                const bx = Math.floor(s.cx / 16), bz = Math.floor(s.cz / 16), r = t === 'village' ? 4 : 3;
                for (let cx = bx - r; cx <= bx + r; cx++) for (let cz = bz - r; cz <= bz + r; cz++) w.ensureChunk(cx, cz);
                out.cx = s.cx; out.cz = s.cz; out.level = s.level; out.houses = s.houses && s.houses.length;
                return out; })(__T__)""".replace('__T__', json.dumps(t)))
            print(t, {k: v for k, v in info.items() if k != 'type'})
            if info.get('missing'):
                continue
            cx, cz, L = info['cx'], info['cz'], info['level']
            quiet(d)
            if t == 'village':
                for i in range(3):
                    js("const p = game.player; game.mobs.populateVillages(p, game.world.rng); game.mobs.populatePens(p); game.mobs.populateGolems(p); return 1;")
                    time.sleep(0.4)
            cam(d, [cx + 19, L + (26 if t == 'village' else 13), cz + 19], [cx, L + 2, cz], fly=True, hand=False, hud=False)
            time.sleep(2.4)
            quiet(d)
            snap(d, f'{a.out}/struct_{t}_far.png')
            cam(d, [cx + (15 if t == 'village' else 11), L + 3.2, cz + (15 if t == 'village' else 11)], [cx, L + 3, cz], fly=True, hand=False, hud=False)
            time.sleep(1.6)
            quiet(d)
            snap(d, f'{a.out}/struct_{t}_near.png')
            if t == 'village':
                vclose(d, a, js)
        return finish(d, js)
    finally:
        d.quit()


def vclose(d, a, js):
    """Village close-ups: a porch from its walkway, the loft of a tall house, the animal pen."""
    views = js(r"""(function(){
        const v = window.__v, g = game, out = {};
        const DIRS = [[0,1],[1,0],[0,-1],[-1,0]];
        for (const m of g.mobs.mobs) if (Math.hypot(m.pos.x - v.cx, m.pos.z - v.cz) < 45) m.update = () => {};
        const h = v.houses.find(h => h.porch) || v.houses[0];
        if (h) {
            const dir = DIRS[h.side], perp = [dir[1], dir[0]];
            out.porch = { p: [h.door[0] + 0.5 + dir[0] * 8.5 - perp[0] * 0.7, h.level + 1.01, h.door[1] + 0.5 + dir[1] * 8.5 - perp[1] * 0.7], t: [h.door[0] + 0.5, h.level + 1.8, h.door[1] + 0.5] };
        }
        const th = v.houses.find(h => h.tall);
        if (th) {
            const r = th.rect, hl = th.level;
            const lad = v.writes.filter(wr => wr[3] === 'ladder' && wr[0] > r.x0 && wr[0] < r.x1 && wr[2] > r.z0 && wr[2] < r.z1 && wr[1] === hl + 4)[0];
            if (lad) {
                const ux0 = r.x0 + 1, ux1 = r.x1 - 1, uz0 = r.z0 + 1, uz1 = r.z1 - 1;
                out.loft = { p: [(lad[0] === ux1 ? ux0 : ux1) + 0.5, hl + 5.01, (lad[2] === uz1 ? uz0 : uz1) + 0.5], t: [lad[0] + 0.5, hl + 4.75, lad[2] + 0.5] };
            }
        }
        if (v.pen) {
            const pn = v.pen, r = pn.rect;
            out.pen = { p: [pn.x + 6, v.level + 7.5, pn.z + 6], t: [pn.x, v.level + 1, pn.z] };
        }
        out.house = v.houses[0] ? { p: [v.houses[0].door[0] + 0.5, v.houses[0].level + 1.6, v.houses[0].door[1] + 0.5], t: [v.cx + 0.5, v.level + 2.2, v.cz + 0.5] } : null;
        return out; })()""")
    for name in ('porch', 'loft', 'pen', 'house'):
        vw = views.get(name)
        if not vw:
            continue
        cam(d, vw['p'], vw['t'], fly=False, mode='survival', hand=False, hud=False)
        time.sleep(1.3)
        quiet(d)
        snap(d, f'{a.out}/struct_village_{name}.png')


INV_SETUP = """(function(){ const p = game.player, g = game;
    p.inv.clear(); p.setGameMode('survival'); p.hp = 17; p.hunger = 16; p.armor.set(0, null);
    p.inv.set(0, { id: 'stone_pickaxe', count: 1, dur: 97 }); p.inv.set(1, { id: 'iron_sword', count: 1, dur: 250 }); p.inv.set(2, { id: 'torch', count: 42 });
    p.inv.set(3, { id: 'bread', count: 12 }); p.inv.set(4, { id: 'cobble', count: 57 }); p.inv.set(5, { id: 'bucket', count: 1, dur: 0 });
    p.inv.set(9, { id: 'log_oak', count: 23 }); p.inv.set(11, { id: 'coal', count: 18 }); p.inv.set(14, { id: 'iron_ore', count: 9 }); p.inv.set(17, { id: 'diamond', count: 3 });
    p.inv.set(20, { id: 'iron_helmet', count: 1, dur: 165 }); p.inv.set(22, { id: 'golden_apple', count: 2 }); p.inv.set(24, { id: 'fishing_rod', count: 1, dur: 12 });
    p.inv.set(27, { id: 'bow', count: 1, dur: 384 }); p.inv.set(30, { id: 'apple', count: 6 }); p.inv.set(33, { id: 'string', count: 31 });
    p.armor.set(0, { id: 'leather_helmet', count: 1, dur: 55 }); p.armor.set(2, { id: 'iron_leggings', count: 1, dur: 225 });
    p.adv = { wood: 1, planks: 1, table: 1, pick: 1, stone_pick: 1, sword: 1, furnace: 1, torch: 1, iron: 1, iron_pick: 1, village: 1, trade: 1, stone: 1, breed: 1, tamed: 1, golem: 1 };
    p.selected = 0; return 1; })()"""


def part_ui(a):
    d = load(a.page, a.port, (1280, 720))
    js = JS(d)
    try:
        shot(d, f'{a.out}/ui_title.png', 1.0)                     # the title before any world exists: Create New World and no list
        d.execute_script("game.startWorld({ name: 'Probe', seed: 777, mode: 'survival' })")
        t0 = time.time()
        while time.time() - t0 < 90 and d.execute_script("return game.state") != 'playing':
            time.sleep(0.3)
        time.sleep(1.5)
        quiet(d)
        js(INV_SETUP)
        set_time(d, 0.25)
        time.sleep(4.0)                                     # the wake-up toast is allowed to pass
        snap(d, f'{a.out}/ui_hud.png', hush=False)              # the HUD over the game at the spawn
        js("(function(){ UI._bookOpen = true; UI.buildInventoryScreen(game.player, false); UI.show('inv'); return 1; })()")
        shot(d, f'{a.out}/ui_inventory_book.png')
        js("(function(){ UI._bookOpen = false; UI.buildInventoryScreen(game.player, false); UI.show('inv'); return 1; })()")
        shot(d, f'{a.out}/ui_inventory.png')
        js("(function(){ UI.buildInventoryScreen(game.player, true); UI.show('table'); return 1; })()")
        shot(d, f'{a.out}/ui_table.png')
        js("""(function(){ const g = game, p = g.player, w = g.world, x0 = window.__x0, z0 = window.__z0;
            const bx = Math.floor(p.pos.x) + 3, by = Math.floor(p.pos.y), bz = Math.floor(p.pos.z) - 2;
            for (let dx = -2; dx <= 3; dx++) for (let dz = -3; dz <= 0; dz++) for (let y = by + 5; y >= by + 1; y--) w.setBlock(bx + dx, y, bz + dz, 0, { save: false });
            w.setBlock(bx, by, bz, blkId('chest')); w.setBlock(bx + 1, by, bz, blkId('chest'));
            let e = w.entities.get(bx + ',' + by + ',' + bz);
            const items = { 0: ['cobble', 64], 1: ['cobble', 13], 3: ['coal', 44], 5: ['iron_ingot', 22], 9: ['bread', 7], 13: ['gold_ingot', 5], 17: ['diamond', 12], 20: ['redstone', 33], 24: ['iron_ore', 31], 30: ['oak_sapling', 6], 35: ['gunpowder', 9], 40: ['wheat', 21], 44: ['lapis', 14], 48: ['emerald', 3], 50: ['iron_pickaxe', 1] };
            for (const i in items) e.items[+i] = { id: items[i][0], count: items[i][1], dur: items[i][0].endsWith('pickaxe') ? 190 : 0 };
            UI.buildChestScreen(p, bx + ',' + by + ',' + bz); UI.show('chest'); return 1; })()""")
        shot(d, f'{a.out}/ui_chest.png')
        js("""(function(){ const g = game, p = g.player, w = g.world;
            const bx = Math.floor(p.pos.x) + 5, by = Math.floor(p.pos.y), bz = Math.floor(p.pos.z) - 2;
            for (let dx = 4; dx <= 7; dx++) for (let dz = -3; dz <= 0; dz++) for (let y = by + 5; y >= by + 1; y--) w.setBlock(Math.floor(p.pos.x) + dx, y, bz + 2 + dz, 0, { save: false });
            w.setBlock(bx, by, bz, blkId('furnace')); w.setMeta && w.setMeta(bx, by, bz, { facing: 0 });
            const e = w.entities.get(bx + ',' + by + ',' + bz) || { type: 'furnace', input: { id: 'iron_ore', count: 7, dur: 0 }, fuel: { id: 'coal', count: 12, dur: 0 }, output: { id: 'iron_ingot', count: 3, dur: 0 }, burn: 400, burnMax: 1600, progress: 500 };
            Object.assign(e, { input: { id: 'iron_ore', count: 7, dur: 0 }, fuel: { id: 'coal', count: 12, dur: 0 }, output: { id: 'iron_ingot', count: 3, dur: 0 }, burn: 400, burnMax: 1600, progress: 500 });
            w.entities.set(bx + ',' + by + ',' + bz, e);
            UI.buildFurnaceScreen(p, bx + ',' + by + ',' + bz); UI.show('furnace'); return 1; })()""")
        shot(d, f'{a.out}/ui_furnace.png')
        js("(function(){ const p = game.player; UI.close(); p.setGameMode('creative'); UI.buildCreativeScreen(p); UI.show('creative'); return 1; })()")
        shot(d, f'{a.out}/ui_creative.png')
        js("(function(){ const p = game.player; UI.close(); p.setGameMode('survival'); game.setPaused(true); document.getElementById('btnAdv').onclick(); return 1; })()")
        shot(d, f'{a.out}/ui_advancements.png')
        js("document.getElementById('btnPauseHelp').onclick(); return 1;")
        shot(d, f'{a.out}/ui_help.png')
        js("game.setPaused(true); return 1;")
        shot(d, f'{a.out}/ui_pause.png')
        js("document.getElementById('btnPauseSettings').onclick(); return 1;")
        shot(d, f'{a.out}/ui_settings.png')
        js("(function(){ const g = game; g.setPaused(false); UI.close(); g.state = 'playing'; UI.show('death'); return 1; })()")
        shot(d, f'{a.out}/ui_death.png')
        return finish(d, js)
    finally:
        d.quit()


def part_sky(a):
    d = boot(a.seed, port=a.port, page=a.page)
    js = JS(d)
    try:
        quiet(d)
        info = js("""(function(){ const g = game, p = g.player, gen = g.world.gen;
            // high open ground near the spawn, for a view over the landscape to the horizon
            let best = null;
            for (let r = 20; r <= 60 && !best; r += 4) for (let k = 0; k < 16 && !best; k++) {
                const a = k / 16 * Math.PI * 2, x = Math.round(p.pos.x + Math.cos(a) * r), z = Math.round(p.pos.z + Math.sin(a) * r), h = gen.heightAt(x, z);
                if (gen.biomeAt(x, z) !== 'ocean') best = { x: x + 0.5, z: z + 0.5, y: h + 1 };
            }
            return best; })()""")
        x, z, y = info['x'], info['z'], info['y']
        for label, t in (('dawn', 0.0), ('morning', 0.1), ('noon', 0.25), ('evening', 0.4), ('dusk', 0.5), ('night', 0.8)):
            set_time(d, t, 0.9)
            cam(d, [x, y + 3, z], [x - 40, y + 9, z - 40], fly=True, hand=False, hud=False)
            time.sleep(1.2)
            snap(d, f'{a.out}/sky_{label}.png')
        set_time(d, 0.3, 0.6)
        for label, kind in (('rain', 'rain'), ('storm', 'storm')):
            js("game.world.weather = { type: '%s', intensity: 1, timer: 9999 }; return 1;" % kind)
            cam(d, [x, y + 3, z], [x - 40, y + 9, z - 40], fly=True, hand=False, hud=False)
            time.sleep(2.5)
            snap(d, f'{a.out}/sky_{label}.png')
        js("game.world.weather = { type: 'clear', intensity: 0, timer: 9999 }; return 1;")
        # under ground: a gallery cut in the deepslate with ores, torches and a pool of lava
        set_time(d, 0.25, 0.4)
        arena(d)
        js("""(function(){ const set = window.__set, L = 14;
            // solid rock from the gallery's ceiling up to where the open air was cleared
            for (let x = -8; x <= 8; x++) for (let z = -8; z <= 8; z++) for (let y = L + 5; y <= 58; y++) set(x, y, z, ((x * 3 + y + z * 5) % 11 === 0) ? 'deepslate_tiles' : 'deepslate');
            // the gallery itself: seven by seven, four high, sealed in deepslate
            for (let x = -4; x <= 4; x++) for (let z = -4; z <= 4; z++) for (let y = L; y <= L + 4; y++) set(x, y, z, (Math.abs(x) === 4 || Math.abs(z) === 4 || y === L || y === L + 4) ? 'deepslate' : 0);
            const veins = [[-4, 16, -2, 'deepslate_iron_ore'], [-4, 17, -1, 'deepslate_iron_ore'], [-4, 16, -1, 'deepslate_copper_ore'], [2, 16, -4, 'deepslate_diamond_ore'], [3, 17, -4, 'deepslate_diamond_ore'],
                           [-2, 17, 4, 'deepslate_gold_ore'], [-1, 16, 4, 'deepslate_redstone_ore'], [4, 16, 1, 'deepslate_lapis_ore'], [4, 17, 2, 'deepslate_coal_ore'], [4, 15, 0, 'deepslate_emerald_ore']];
            for (const v of veins) set(v[0], v[1], v[2], v[3]);
            // light, a puddle of lava in the floor, a crate of planks and a fence
            set(0, L + 4, 0, 'glowstone'); set(-3, L + 1, -3, 'torch'); set(3, L + 1, 3, 'lantern');
            set(1, L, 1, 'lava'); set(2, L, 1, 'lava'); set(1, L, 2, 'lava'); set(2, L, 2, 'lava');
            set(-3, L + 1, 2, 'planks'); set(-3, L + 2, 2, 'barrel'); set(-2, L + 1, 2, 'fence'); set(2, L + 1, -3, 'cobweb'); set(3, L + 2, -3, 'cobweb');
            return 1; })()""")
        x0, z0 = js("return [window.__x0, window.__z0]")
        cam(d, [x0 - 2.5, 15.01, z0 - 2.6], [x0 + 1.2, 14.9, z0 + 1.6], fly=False, mode='survival', hand=False, hud=False)
        time.sleep(1.5)
        snap(d, f'{a.out}/sky_underground.png')
        # under water
        js("""(function(){ const set = window.__set, L = 62;
            for (let x = -8; x <= 8; x++) for (let z = -8; z <= 8; z++) { for (let y = 74; y >= 59; y--) set(x, y, z, 0); set(x, 59, z, 'stone'); }
            for (let x = -6; x <= 6; x++) for (let z = -6; z <= 6; z++) { for (let y = 60; y <= 63; y++) set(x, y, z, 'water'); }
            for (let x = -7; x <= 7; x++) for (let z = -7; z <= 7; z++) if (Math.abs(x) === 7 || Math.abs(z) === 7) { for (let y = 60; y <= 64; y++) set(x, y, z, 'stone'); }
            for (let x = -7; x <= 7; x++) for (let z = -7; z <= 7; z++) if (Math.abs(x) !== 7 && Math.abs(z) !== 7) set(x, 64, z, x % 3 === 0 && z % 3 === 0 ? 'glass' : 'stone');
            set(-4, 60, -4, 'clay'); set(3, 60, 2, 'clay'); set(0, 60, -5, 'sandstone'); set(4, 60, -3, 'sandstone');
            return 1; })()""")
        cam(d, [x0 + 0.5, 60.05, z0 + 5.5], [x0 - 1, 60.9, z0 - 2], fly=False, mode='survival', hand=False, hud=False)
        time.sleep(1.5)
        snap(d, f'{a.out}/sky_underwater.png')
        return finish(d, js)
    finally:
        d.quit()


PARTS = {'atlas': part_atlas, 'blocks': part_blocks, 'terrain': part_terrain, 'mobs': part_mobs, 'player': part_player,
         'structures': part_structures, 'ui': part_ui, 'sky': part_sky}


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('part', choices=list(PARTS))
    ap.add_argument('args', nargs='*')
    ap.add_argument('--out', default=DEFAULT_OUT)
    ap.add_argument('--page', default='')
    ap.add_argument('--port', type=int, default=None)
    ap.add_argument('--seed', type=int, default=4242)
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)
    ok = PARTS[a.part](a)
    print('JS errors:' if not ok else 'done,', 'see', a.out)
    sys.exit(0 if ok else 1)


if __name__ == '__main__':
    main()
