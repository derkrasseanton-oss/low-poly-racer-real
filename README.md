# Low Poly Racer

A 3D browser racing game in the style of **Kenney's "Starter Kit Racing"**: low-poly trucks and a motorbike race on circuits built from **track tiles**, surrounded by **realistic nature** (grass, flowers, trees, water, light and shadow). It runs on **PC and mobile** and has **multiplayer for up to 8 players** that works without your own server. The game is built so you can host it for free on **GitHub Pages**.

## Features

- **Kenney's system:** tracks are laid out from tiles like the GridMap in the kit (straight, 90° corner, start/finish with arch), plus Kenney's speed bumps and tent sites.
- **Choose a track:** *Ready-made* (nine circuits full of decoration: Autumn Avenue, Forest Ring, Winter Pass, Beach Run, Mud Track, Desert Rally, Canyon Jumps, Night Race, Mountain Pass), *Random* (every number 1–99999 is its own circuit, no. 0 is the original circuit from the Starter Kit) or *Custom* (from the track editor).
- **Surfaces:** asphalt, **mud** (slippery, slower, puddles and ruts, mud chunks, the car gets dirty, mud splashes on the screen), **sand** (a bit slippery, dust clouds, fine grain and wind ripples; tires dig visible grooves) and **water crossings** (the track runs straight through a river or lagoon with a shallow bank and foam; slows you a lot, spray, bow wave and foam, washes the car clean again).
- **Height:** tracks with climbs, descents and elevated roads on concrete walls (ready-made tracks, many random tracks and in the editor with "Higher/Lower", up to 4 levels = 8 m). Uphill you get a little slower, downhill faster.
- **Multiple levels:** a track may cross itself. One road then runs over a **bridge** above the other, which passes through an **underpass** with concrete abutments. Cars on the bridge and in the underpass don't collide.
- **Mountain Pass:** hairpins up to 8 m high with retaining walls, sections carved into the rock, a bridge over its own track, a jump at the very top, a waterfall with pool and spray, cherry trees, flower fields, a mud pit, stone walls, canopies at the start and a railway bridge with a moving train by the turquoise beach.
- **"Mountains" world:** green slopes, pines, rocks, big yellow and white flower fields, pink cherry trees and a sea with light patterns in the shallow water.
- **Track decoration:** red-and-white kerbs in every corner, "SLOW" before hairpins, arrow chevrons at the start of long straights.
- **Cherry blossoms:** pink trees drop petals onto a carpet of blossoms that cars swirl up on "High".
- **Big leafy trees** whose crowns hang over the track and turn see-through above your own car, so you always see where you're going.
- **Rain:** wet, shiny road with raindrop rings, puddles and large sheets of water across the road (on "High" they reflect the sky and trees), spray, wet leaves, white direction arrows before corners.
- **Vehicles from the kit:** Pickup, Rancher, Surfer, Wagon and Bike (motorbike).
- **Paint shop** (main menu → garage → "Paint shop"): paint color and second color (10 presets or any custom color), pattern (solid, racing stripes, side stripe, two-tone, checkers, flames), finish (gloss, metallic, matte, chrome) and a race number 1–99 on the doors. Other players see your paint job in multiplayer, AI opponents get their own paint jobs.
- **Visible damage** (race setting "Damage": off, visible, visible + slower): hard hits against barriers or other cars dent the body where the impact happened (front, rear, sides), with scratches and bare metal. Badly damaged cars smoke from the engine; with "visible + slower" a car loses up to 20 % of its top speed. In multiplayer the host's setting applies.
- **Driving physics like in the kit:** the throttle sets a gear, the vehicle turns quickly and slides around corners. Long drifts charge a boost.
- **Kenney camera:** fixed angled view from above that zooms out at high speed. Alternatively chase, high and close cameras.
- Kenney's sounds for engine, tire squeal and impacts, plus the typical smoke puffs. When drifting, thick smoke hangs in the air for a long time, skid marks stay on the asphalt, and headlights and tail lights glow during the day too (brake lights brighter when braking).
- 6 worlds: Meadow, Tropical Beach, Autumn Forest, Winterland, Canyon, Mountains.
- Day, evening or night (with headlights and street lamps). Weather: clear, rain, thunderstorm, snow, blizzard or fog, each with its own effects.
- AI opponents, lap and best times, minimap, results table.
- Touch controls with a **direction joystick** (or arrow buttons/slider), auto throttle, steering assist and vibration. Plus keyboard and controller.
- **Racing-style main menu:** slanted menu bars, garage with a large vehicle image and stat bars (speed, acceleration, grip, handling), paint and driver name, rotating tips. On phones the garage sits below the menu bars.
- Graphics quality adapts to the device automatically (Low/Medium/High, plus dynamic resolution). "High" adds:
  - **Ambient occlusion** (soft shadows in corners, at the foot of barriers, under cars and in the grass) and **soft contact shadows** (sharp right next to an object, softer further away) with a 4096 shadow map.
  - **Real reflections** in puddles, on wet asphalt, in the water of mud ruts and in rivers (sky, trees, barriers, cars).
  - **Deep 3D mud layer** that tires dig grooves into, with standing water and rain rings. **3D mud chunks** fly off the tires and stay on the track for a while.
  - **Leaf carpet** with leaf piles on autumn tracks: cars swirl the leaves up, they glide and land again.
  - **Drifting cloud shadows** in sunshine, **headlights** in daytime rain too.
  - Bloom, miniature blur, sharpening, punchier colors, a light vignette, lens color fringes and film grain (the screen effects can be turned off).
  - `?ao=0` in the address turns ambient occlusion off for comparison.
- **Jump ramps** with real jumps, a **thick 3D snow layer** on the road (snowfall and Winterland) that tires carve deep ruts into, with snowdrifts at the barriers, reflective **puddles** in the rain, leaves, fences and spectators.
- **Track editor** (see below): build your own circuits, test, save and share them and race them in single player and multiplayer.

## Publish on GitHub (GitHub Pages)

1. Sign in at [github.com](https://github.com) (or create a free account).
2. Click **+** at the top right → **New repository**. Enter a name, e.g. `low-poly-racer`, choose **Public** and click **Create repository**.
3. Unzip the ZIP file on your computer.
4. In the new repository click **uploading an existing file** (or **Add file → Upload files**). Drag **the contents** of the unzipped folder into the window, i.e. `index.html` and the folders `assets`, `css`, `js`, `kenney`, `lib` etc., not the outer folder itself. Then click **Commit changes** at the bottom.
5. In the repository go to **Settings → Pages**. Under **Source** choose **Deploy from a branch**, under **Branch** `main` and `/ (root)`, and click **Save**.
6. After 1–2 minutes the game is online at:
   `https://YOUR-GITHUB-NAME.github.io/low-poly-racer/`

You can send this link to friends. It works on PC, tablet and phone.

> Tip for phones: open the link and choose **"Add to Home Screen"** in the browser menu. The game then starts full screen like an app.

## Multiplayer

1. One player taps **Multiplayer → Create room** and gets a 5-character **room code**.
2. With **Copy link** or **Share** they send the invite link to the others. Alternatively the others enter the code under **Multiplayer → Join**.
3. The host sets world, time of day, weather, laps, AI opponents and track and starts the race.

**How it works:** GitHub Pages can only serve files, it can't run a game server. So the devices connect directly to each other (WebRTC via the [PeerJS](https://peerjs.com) library). Only to find the other players is the free public PeerJS matchmaking server used briefly. The game data itself goes directly between the devices, with the host in the middle. Large messages (the track at race start) are split into small pieces automatically.

**If connecting doesn't work:**
- Some company, school or hotel networks block WebRTC. Try your home Wi-Fi or mobile data instead.
- All players must open the same version of the game (same link). An old open page shows "Different game version – please reload the page."
- If the public PeerJS server is ever overloaded, you can run your own: start `npx peer --port 9000` on a server with Node.js and set `PEER_SERVER` in `js/config.js`, e.g. `{ host: 'your-server.com', port: 443, path: '/', secure: true }`.

## Poki version

The same code also builds a version for [Poki](https://developers.poki.com):

```
python3 tools/build_poki.py ../low-poly-racer-poki --netlib-id YOUR-POKI-GAME-ID
```

What is different in the Poki build:
- **Open lobbies:** multiplayer uses Poki's networking library [Netlib](https://github.com/poki/netlib) instead of PeerJS. The multiplayer menu lists all public rooms (host, track, lobby or racing, players), has **Quick Play** (joins an open room or creates one) and lets the host switch the room between public and private. Joining with a code still works.
- **Poki SDK:** loading finished, gameplay start/stop, an ad break before single player races, on the final multiplayer results and when leaving a race (sound and keys are off while an ad runs), invite links through Poki and an optional rewarded ad that unlocks the chrome paint finish.
- No external links, no PeerJS, no web app manifest, and the embedded model copy (`kenney/kenney-data.js`) is left out.

`--netlib-id` is optional (a built-in UUID is used otherwise), but Poki suggests using your Poki game id. Local tests of the Poki build run against stand-ins for the SDK and Netlib, because the real ones only work online.

## Controls

| Action | PC | Controller | Mobile |
|---|---|---|---|
| Throttle / brake (reverse) | W / S or ↑ / ↓ | RT / LT | auto throttle, BRAKE |
| Steer | A / D or ← / → | left stick | joystick on the left |
| Drift | Space | B | DRIFT |
| Switch camera | C | Y | pause menu |
| Back on track | R | Back | – |
| Pause | Esc or P | Start | pause button top right |
| Sound on/off | M | – | settings |

**Mobile joystick:** put your thumb anywhere on the left half of the screen and drag in the direction you want the vehicle to go on screen. It steers there by itself, no matter which way it is facing. If you prefer classic left/right steering, switch to arrow buttons or a slider under **Settings → Mobile controls**.

## Track editor

In the main menu choose **Track Editor**. The editor has five sections:

- **Track:** hold the mouse button or your finger and drag across the tiles. Dragging back deletes again, dragging to the green start point closes the loop. **Bridges:** drag the track across a straight tile at a right angle – a crossing is created there, the second pass is automatically one level higher on a bridge, and the tile after it continues straight. Directly before and after the bridge you need a straight (for the slope); use **Higher/Lower** to raise the bridge further. Dragging from one point of a finished loop to another reroutes the track. Plus delete, set start/finish, reverse direction and use a ready-made track, a random track or the Kenney original as a template.
- **Parts:** put ramps, speed bumps and boost pads on straight tiles (bumps and boost pads left, middle or right depending on where you tap). Under **Surface** turn tiles into asphalt, mud, sand or water. Use **Higher/Lower** to raise or lower tiles (up to 4 levels): slopes are created automatically on straights, corners and start/finish stay flat.
- **Terrain:** choose between **Build it yourself** (default for new tracks: no random terrain, no automatic trees, rocks, fences, street lamps or spectators – only what you build) and **Automatic** (the game adds hills and nature). Brushes to **raise, lower, smooth, flatten** and **dig a lake** (below the water level a lake appears), plus hill/hollow stamps. Under **Paint ground** paint grass, flower meadow, lawn, dirt, sand or rock – grass and flowers only grow in the game where grass is painted. Brush size and strength are on the right in the properties panel.
- **Objects:** more than 40 objects in three categories, each with a thumbnail:
  - *Nature:* deciduous tree, pine tree, palm, cactus, bush, big tree, autumn trees (orange, red, yellow), cherry tree (big and small, with falling petals), rock, boulder, stones, mesa, flowers, waterfall (with pool and spray, the size sets the height), mud pit (with tires and a stone wall).
  - *Race track:* tire stack, tire wall, traffic cone, hay bales, barrier, wooden fence, corner sign, banner, finish flag, street lamp (lights up at night), arch, stone wall.
  - *Buildings & people:* spectators, grandstand with crowd, tent, wooden hut, pit garage, tower, barrels, crates, canopy (red and white), railway track, train.
  A ghost image shows where the object will land. A click places one, dragging places several at a suitable spacing. Set rotation and size on the right (or random). With **Select**, click an object to move, rotate, resize, duplicate or delete it; the **Eraser** deletes everything under the brush.
- **World:** world, time of day and weather for the test drive.

**Test ▶** starts a test drive right away; the pause menu takes you back to the editor. **Save** stores the track in the browser. It then appears in the single player and multiplayer menus under **Track**. In multiplayer all players get the track from the host automatically. **Share** gives you a track code (or a file) that friends load with **Import**. Undo/redo: Ctrl+Z / Ctrl+Y.

PC: right or middle mouse button (or Shift + drag) pans the view, the mouse wheel zooms, Q/E rotates, T toggles the top view, 1–5 switches sections, G toggles the grid, V picks Select. Objects: R rotates (Shift+R back), [ and ] size or brush size, Del deletes, Ctrl+D duplicates, Esc clears the selection. Mobile: pan and zoom with two fingers, file functions are behind ☰.

## Testing locally

Because the game uses JavaScript modules, double-clicking `index.html` does not work. Start a small web server in the project folder, for example:

```bash
python3 -m http.server 8000
```

Then open `http://localhost:8000` in the browser.

## Customizing

- `js/props.js`: the editor's object catalog (geometry, thumbnails); `js/land.js`: self-built landscape (height and ground grid).
- `js/hq.js`: effects of the "High" level (ambient occlusion, soft shadows, reflections, mud chunks, leaf carpet, cloud shadows).
- `js/config.js`: vehicles (speed, acceleration, grip, turn rate), colors, tile size, worlds, times of day, weather and graphics levels.
- `js/track.js`: track generator. The original circuit is stored there as a list of grid cells (`KENNEY_CELLS`), so you can add your own circuits too.
- `js/maps.js`: the ready-made tracks (tile path, heights, theme and fixed objects).
- `tools/make_textures.py`: regenerates the landscape textures in `assets/` (needs Python with `numpy`, `opencv-python` and `pillow`).

## Files

```
index.html            start page with menus and HUD
css/style.css         look of the interface
js/main.js            startup, renderer, post effects
js/game.js            game flow, single player, multiplayer logic
js/editor.js          track editor
js/maps.js            ready-made tracks (tile path + theme, decoration is generated from it)
js/kenney.js          loads Kenney's models, paint jobs and damage, thumbnails
js/track.js           tile track generator, collision data, bridges, tile meshes
js/world.js           terrain, water, sky, light, plants, decoration
js/scenery.js         waterfall, mud pit, railway with train, cherry blossoms, kerbs, road markings
js/car.js             vehicles and driving physics (based on Kenney's vehicle.gd)
js/camera.js          Kenney camera and other cameras
js/ai.js              AI drivers
js/weather.js         rain, thunderstorms, snow, fog, leaves, fireflies …
js/screenfx.js        drops and frost on the screen
js/vegetation.js      trees, grass, rocks
js/effects.js         smoke, sparks, skid marks
js/net.js             multiplayer (PeerJS) for GitHub Pages
js/lobbynet.js        multiplayer with open lobbies (Poki Netlib) for the Poki build
js/poki.js            Poki SDK wrapper (ads, gameplay events, invite links); no-op outside Poki
js/platform.js        which build is running (web or poki)
js/hq.js              effects of the "High" level (AO, soft shadows, reflections, mud chunks, leaf carpet)
js/props.js           object catalog of the editor
js/land.js            self-built landscape (height and ground grid)
js/ui.js, input.js, audio.js, assets.js, util.js
kenney/               models, texture, sounds and smoke sprite from Starter Kit Racing
lib/                  three.js, PeerJS and Poki Netlib (bundled locally)
tools/build_poki.py   builds the Poki version
assets/               landscape textures (procedurally generated)
```

## Licenses

- Vehicles, track tiles, sounds and smoke sprite: [Kenney – Starter Kit Racing](https://github.com/KenneyNL/Starter-Kit-Racing), **CC0** (public domain, see `kenney/LICENSE.txt`). The driving physics and camera are based on the kit's MIT-licensed code.
- Fonts [Russo One](https://fonts.google.com/specimen/Russo+One) and [Exo 2](https://fonts.google.com/specimen/Exo+2) – SIL Open Font License, embedded locally (`assets/fonts/OFL.txt`), so no connection to Google Fonts is needed.
- [three.js](https://threejs.org) – MIT license (`lib/three-LICENSE.txt`)
- [PeerJS](https://peerjs.com) – MIT license (`lib/peerjs-LICENSE.txt`)
- [Poki Netlib](https://github.com/poki/netlib) – ISC license, includes eventemitter3 (MIT) (`lib/netlib-LICENSE.txt`)
- The landscape textures were generated with `tools/make_textures.py` and may be used freely.
