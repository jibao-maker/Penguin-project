import * as THREE from 'three';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';

// ---- Scene, camera and renderer ----
const scene = new THREE.Scene();

const camera = new THREE.PerspectiveCamera(
    50, window.innerWidth / window.innerHeight, 0.1, 1000
);
camera.position.set(0, 9, 23);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(window.innerWidth, window.innerHeight);
document.body.appendChild(renderer.domElement);

// ---- Music ----
// Playback is only started by pressing Enter (see onKeyDown).

const listener = new THREE.AudioListener();
camera.add(listener);

const music = new THREE.Audio(listener);


const audioLoader = new THREE.AudioLoader();
audioLoader.load('music/Snow-Cakes-with-friends.mp3', function( buffer ) {
    music.setBuffer(buffer);
    music.setLoop(true);
    music.setVolume(0.5);
})

// Y rotation that makes a model (built facing -z) face along `dir`.
function headingOf(dir) {
    return Math.atan2(-dir.x, -dir.z);
}

// ---- Lights, shared materials and the ground ----
scene.add(new THREE.AmbientLight(0xffffff, 1));

const sunlight = new THREE.DirectionalLight(0xffeed5, 0.8);
sunlight.position.set(-8, 20, 10);
scene.add(sunlight);
const snowMaterial = new THREE.MeshPhongMaterial({ color: 0xf7fbff });
const iceMaterial = new THREE.MeshPhongMaterial({
    color: 0x2a9fd6,
    shininess: 50,
    specular: 0xffffff
});

const snow = new THREE.Mesh(new THREE.PlaneGeometry(400, 400, 100, 100), snowMaterial);  // subdivided so shapeSnow can move its vertices
snow.rotation.x = -Math.PI / 2;
snow.position.set(0, -0.13, -30);
scene.add(snow);

// ---- Track layout: a random closed loop on the x/z plane ----
const track_width = 16;

// Quality test for a candidate loop. Rejects it if it
//   - turns tighter than radius 11,
//   - changes turning direction fewer than 4 times, or
//   - passes too close to a distant part of itself.
function trackIsGood(curve) {
    const n = 200;
    const gap = curve.getLength() / n;
    const pts = curve.getSpacedPoints(n);  // first and last points coincide on a closed curve
    pts.pop();

    let side = 0, turned = 0, switches = 0;
    for (let i = 0; i < n; i++) {
        const a = pts[(i + 1) % n].clone().sub(pts[i]);
        const b = pts[(i + 2) % n].clone().sub(pts[(i + 1) % n]);
        const angle = Math.atan2(a.x * b.z - a.z * b.x, a.dot(b));  // signed angle between neighbouring segments
        if (Math.abs(angle) * 11 > gap) return false;  // angle / gap = curvature
        turned += angle;
        if (Math.abs(turned) > 0.35) {
            if (side && Math.sign(turned) !== side) switches++;
            side = Math.sign(turned);
            turned = 0;
        }
    }
    if (switches < 4) return false;

    for (let i = 0; i < n; i++) {
        for (let j = i + 1; j < n; j++) {
            const apart = Math.min(j - i, n - (j - i)) * gap;
            if (apart > track_width * 3 && pts[i].distanceTo(pts[j]) < track_width * 1.2) return false;
        }
    }
    return true;
}

// Convex hull of points on the x/z plane (monotone chain algorithm).
function convexHull(pts) {
    const p = [...pts].sort((a, b) => a.x - b.x || a.z - b.z);
    const cross = (o, a, b) => (a.x - o.x) * (b.z - o.z) - (a.z - o.z) * (b.x - o.x);
    const lower = [], upper = [];
    for (const q of p) {
        while (lower.length > 1 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop();
        lower.push(q);
    }
    for (const q of [...p].reverse()) {
        while (upper.length > 1 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop();
        upper.push(q);
    }
    lower.pop(); upper.pop();
    return lower.concat(upper);
}

// Builds random loops until one passes trackIsGood:
//   1. take the convex hull of random points,
//   2. offset each edge midpoint in or out to create bends,
//   3. push apart points closer than 24 units,
//   4. smooth with a closed Catmull-Rom spline.
function makeTrackCurve() {
    while (true) {
        const scatter = [];
        for (let i = 0; i < 16; i++) scatter.push(new THREE.Vector3(rng(-85, 85), 0, rng(-85, 85)));

        const hull = convexHull(scatter);
        const points = [];
        for (let i = 0; i < hull.length; i++) {
            const a = hull[i], b = hull[(i + 1) % hull.length];
            const edge = b.clone().sub(a);
            const normal = new THREE.Vector3(-edge.z, 0, edge.x).normalize();
            const mid = a.clone().add(b).multiplyScalar(0.5).addScaledVector(normal, rng(-0.5, 0.5) * edge.length());
            points.push(a, mid);
        }

        for (let k = 0; k < 4; k++) {
            for (let i = 0; i < points.length; i++) {
                for (let j = i + 1; j < points.length; j++) {
                    const gap = points[j].clone().sub(points[i]);
                    if (gap.length() < 24) {
                        gap.setLength((24 - gap.length()) / 2);
                        points[j].add(gap);
                        points[i].sub(gap);
                    }
                }
            }
        }

        const curve = new THREE.CatmullRomCurve3(points, true);
        if (trackIsGood(curve)) return curve;
    }
}

const track_curve = makeTrackCurve();
const track_length = track_curve.getLength();

// ---- Elevation ----
// Height is a sum of random cosine waves. Each completes a whole number of cycles per lap,
// so the loop joins up, and each (cos - 1) term makes the start line height 0.
const waves = [];
for (let k = 0; k < 4; k++) {
    const freq = 1 + Math.floor(Math.random() * 6);  // cycles per lap
    waves.push({ freq, amp: rng(10, 20) / freq * (Math.random() < 0.5 ? -1 : 1) });  // faster waves are smaller
}
let heightScale = 1;  // set below to limit steepness
// u is the fraction of a lap, 0 to 1.
function trackHeight(u) {
    let h = 0;
    for (const w of waves) h += w.amp * (Math.cos(2 * Math.PI * w.freq * u) - 1);
    return h * heightScale;
}

// Scale all heights down if the steepest slope exceeds 0.35 (rise over run).
let steepest = 0;
for (let i = 0; i < 400; i++) {
    steepest = Math.max(steepest, Math.abs(trackHeight((i + 1) / 400) - trackHeight(i / 400)) / (track_length / 400));
}
heightScale = Math.min(1, 0.35 / steepest);

// Converts track coordinates to world space. Used by nearly everything on the track.
//   dist: distance along the lap from the start line
//   lane: sideways offset from the centre line, positive = right
// Returns position, forward direction and slope (positive = uphill).
function trackFrame(dist, lane) {
    const u = THREE.MathUtils.clamp(dist / track_length, 0, 1);
    const center = track_curve.getPointAt(u);
    const dir = track_curve.getTangentAt(u);
    const slope = (trackHeight(u + 0.001) - trackHeight(u - 0.001)) / (0.002 * track_length);
    return { x: center.x - dir.z * lane, y: trackHeight(u), z: center.z + dir.x * lane, dir, slope };
}

// Ribbon mesh of the ice surface: two vertices per slice, joined by triangles.
function createTrack() {
    const segments = 400;
    const vertices = [];
    const indices = [];

    for (let i = 0; i < segments; i++) {
        const center = track_curve.getPointAt(i / segments);
        const dir = track_curve.getTangentAt(i / segments);

        const sx = -dir.z * track_width / 2;
        const sz = dir.x * track_width / 2;

        const y = trackHeight(i / segments) - 0.10;  // slightly below the objects on it
        vertices.push(center.x - sx, y, center.z - sz);
        vertices.push(center.x + sx, y, center.z + sz);

        const a = i * 2;
        const b = ((i + 1) % segments) * 2;
        indices.push(a, a + 1, b, a + 1, b + 1, b);  // % wraps the last slice to the first
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();

    scene.add(new THREE.Mesh(geometry, iceMaterial));
}

createTrack();

// Moves the ground vertices so they sit just under the track nearby and drop to a valley further out.
// Returns the valley height.
function shapeSnow() {
    const n = 800;
    const spots = track_curve.getSpacedPoints(n);
    const heights = [];
    for (let i = 0; i < n; i++) heights.push(trackHeight(i / n));
    const valley = Math.min(...heights) - 12;

    // Spatial grid of track samples, so each vertex searches only its 3x3 neighbouring cells.
    // CELL must stay at least as large as the blend distance below (track_width / 2 + 50 = 58).
    const CELL = 60;
    const grid = new Map();
    const cellKey = (cx, cz) => cx * 100003 + cz;
    for (let i = 0; i < n; i++) {
        const key = cellKey(Math.floor(spots[i].x / CELL), Math.floor(spots[i].z / CELL));
        if (!grid.has(key)) grid.set(key, []);
        grid.get(key).push(i);
    }

    const pos = snow.geometry.attributes.position;
    for (let v = 0; v < pos.count; v++) {
        const wx = pos.getX(v) + snow.position.x;
        const wz = -pos.getY(v) + snow.position.z;  // the plane is rotated, so local y is world -z

        // Nearest track sample (squared distance). Stays Infinity if none is in range.
        let best = Infinity, h = 0;
        const cx = Math.floor(wx / CELL), cz = Math.floor(wz / CELL);
        for (let dx = -1; dx <= 1; dx++) {
            for (let dz = -1; dz <= 1; dz++) {
                const cell = grid.get(cellKey(cx + dx, cz + dz));
                if (!cell) continue;
                for (const i of cell) {
                    const d = (spots[i].x - wx) ** 2 + (spots[i].z - wz) ** 2;
                    if (d < best) { best = d; h = heights[i]; }
                }
            }
        }

        const away = THREE.MathUtils.smoothstep(Math.sqrt(best), track_width / 2 + 3, track_width / 2 + 50);  // 0 = at track height, 1 = at valley floor
        pos.setZ(v, (1 - away) * (h - 1.0) + away * valley - snow.position.y);  // local z is world height after the rotation
    }
    pos.needsUpdate = true;
    snow.geometry.computeVertexNormals();
    return valley;
}
const valley = shapeSnow();

// ---- Background: fog, sky, clouds, sea, glaciers and icebergs ----
const waterY = valley + 6;  // sea level, partly flooding the valley
scene.fog = new THREE.Fog(0xb5d6ef, 350, 950);

// Repeatable noise in [-1, 1]: the same input gives the same output, so vertices sharing a position
// move together and the mesh doesn't split open.
function iceNoise(x, y, z) {
    const n = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453;
    return (n - Math.floor(n)) * 2 - 1;
}

// Sky dome with a horizon-to-zenith vertex colour gradient. It follows the camera (see animate).
const skyGeo = new THREE.SphereGeometry(900, 32, 16);
const horizonColor = new THREE.Color(0xb5d6ef);
const zenithColor = new THREE.Color(0x244b83);
const skyColors = [];
const skyPos = skyGeo.attributes.position;
for (let v = 0; v < skyPos.count; v++) {
    const t = Math.pow(THREE.MathUtils.clamp(skyPos.getY(v) / 500, 0, 1), 0.7);
    const c = horizonColor.clone().lerp(zenithColor, t);
    skyColors.push(c.r, c.g, c.b);
}
skyGeo.setAttribute('color', new THREE.Float32BufferAttribute(skyColors, 3));
const sky = new THREE.Mesh(skyGeo, new THREE.MeshBasicMaterial({
    vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false
}));
sky.renderOrder = -1;  // draw before everything else
scene.add(sky);

// Clouds: groups of sprites sharing one soft radial-gradient texture.
const cloudCanvas = document.createElement('canvas');
cloudCanvas.width = cloudCanvas.height = 128;
const cloudCtx = cloudCanvas.getContext('2d');
const cloudGradient = cloudCtx.createRadialGradient(64, 64, 0, 64, 64, 64);
cloudGradient.addColorStop(0, 'rgba(255,255,255,0.95)');
cloudGradient.addColorStop(0.5, 'rgba(255,255,255,0.55)');
cloudGradient.addColorStop(1, 'rgba(255,255,255,0)');
cloudCtx.fillStyle = cloudGradient;
cloudCtx.fillRect(0, 0, 128, 128);
const cloudTexture = new THREE.CanvasTexture(cloudCanvas);
cloudTexture.colorSpace = THREE.SRGBColorSpace;
for (let k = 0; k < 14; k++) {
    const a = rng(0, Math.PI * 2), r = rng(380, 700), y = rng(110, 320);
    for (let j = 0; j < 5; j++) {
        const puff = new THREE.Sprite(new THREE.SpriteMaterial({
            map: cloudTexture, transparent: true, opacity: rng(0.55, 0.95), depthWrite: false, fog: false
        }));
        const w = rng(110, 220);
        puff.scale.set(w, w * 0.5, 1);
        puff.position.set(Math.cos(a) * r + rng(-120, 120), y + rng(-15, 15), Math.sin(a) * r + rng(-120, 120));
        scene.add(puff);
    }
}

// Sea: a mirror (Reflector) with a translucent blue plane just above it.
const sea = new Reflector(new THREE.PlaneGeometry(4000, 4000), {
    textureWidth: 512, textureHeight: 512, color: 0xaac4d8
});
sea.rotation.x = -Math.PI / 2;
sea.position.y = waterY;
scene.add(sea);
const seaTint = new THREE.Mesh(
    new THREE.PlaneGeometry(4000, 4000),
    new THREE.MeshPhongMaterial({
        color: 0x063a5e, transparent: true, opacity: 0.6, shininess: 150, specular: 0x88bbdd,
        polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4  // helps prevent z-fighting
    })
);
seaTint.rotation.x = -Math.PI / 2;
seaTint.position.y = waterY + 0.1;
scene.add(seaTint);

// Box with a jagged top and displaced faces, coloured blue at the base to white at the top.
function makeGlacierWall(width, height, depth) {
    const geo = new THREE.BoxGeometry(width, height, depth, 36, 8, 4);
    const p = geo.attributes.position;
    const blue = new THREE.Color(0x5fb4ea), white = new THREE.Color(0xf2fbff);
    const colors = [];
    for (let v = 0; v < p.count; v++) {
        let x = p.getX(v), y = p.getY(v), z = p.getZ(v);
        if (y > height / 2 - 0.01) {  // top face vertices only
            y += (iceNoise(x, 1, z) * 0.5 + 0.1) * height * 0.28;
            if (iceNoise(Math.round(x / 12), 5, 5) > 0.7) y += height * 0.35;  // occasional tower
        }
        x += iceNoise(x, y, 2) * 3;  // creases
        z += iceNoise(x, y + 1, z) * 5;
        p.setXYZ(v, x, y, z);

        const t = THREE.MathUtils.clamp((y + height / 2) / height * 1.3, 0, 1);
        const streak = 1 + iceNoise(Math.round(x / 6), 0, 0) * 0.06;  // vertical streaks
        const c = blue.clone().lerp(white, t).multiplyScalar(streak);
        colors.push(c.r, c.g, c.b);
    }
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    const wall = new THREE.Mesh(geo, glacierMaterial);
    wall.userData.height = height;
    return wall;
}

// Distorted icosahedron. `blueness` (0 to 1) tints the upper part.
function makeIceberg(size, blueness) {
    const geo = new THREE.IcosahedronGeometry(1, 2);
    const p = geo.attributes.position;
    const deep = new THREE.Color(0x3d9fe0);
    const top = new THREE.Color(0xeaf7ff).lerp(new THREE.Color(0x7cc8f5), blueness);
    const stretch = rng(0.9, 1.9), sx = rng(0.8, 1.4), sz = rng(0.8, 1.4);
    const colors = [];
    for (let v = 0; v < p.count; v++) {
        let x = p.getX(v), y = p.getY(v), z = p.getZ(v);
        const r = 1 + iceNoise(x * 3, y * 3, z * 3) * 0.25;
        x *= r * sx;
        z *= r * sz;
        y = y > 0 ? y * stretch * r : y * 0.5;  // stretch above the waterline, flatten below
        const pinch = y > 0.5 ? Math.max(0.35, 1 - (y - 0.5) * 0.6) : 1;  // taper the peak
        p.setXYZ(v, x * pinch * size, y * size, z * pinch * size);

        const c = deep.clone().lerp(top, THREE.MathUtils.clamp((y + 0.3) / 1.5, 0, 1));
        colors.push(c.r, c.g, c.b);
    }
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    return new THREE.Mesh(geo, glacierMaterial);
}

// Shared by all walls and icebergs; their colour comes from the vertices.
// The emissive tint keeps shadowed faces blue.
const glacierMaterial = new THREE.MeshPhongMaterial({ vertexColors: true, flatShading: true, shininess: 70, specular: 0x88aacc, emissive: 0x2a5a8a });

// Random point between minR and maxR from the origin that is well clear of the track.
const shoreSpots = track_curve.getSpacedPoints(300);
function randomSeaSpot(minR, maxR) {
    while (true) {
        const a = rng(0, Math.PI * 2), r = rng(minR, maxR);
        const x = Math.cos(a) * r, z = Math.sin(a) * r;
        let best = Infinity;
        for (const s of shoreSpots) best = Math.min(best, (s.x - x) ** 2 + (s.z - z) ** 2);
        if (Math.sqrt(best) > track_width / 2 + 60) return { x, z };
    }
}

// Five glacier walls around the horizon, each turned to face the origin.
for (let k = 0; k < 5; k++) {
    const a = (k + rng(-0.25, 0.25)) / 5 * Math.PI * 2;
    const r = rng(430, 520);
    const wall = makeGlacierWall(rng(220, 380), rng(70, 120), rng(50, 80));
    wall.position.set(Math.cos(a) * r, waterY + wall.userData.height / 2 - 10, Math.sin(a) * r);
    wall.rotation.y = Math.atan2(-Math.cos(a), -Math.sin(a));
    scene.add(wall);
}

// Icebergs. More distant ones can be larger so they remain visible.
for (let k = 0; k < 36; k++) {
    const spot = randomSeaSpot(90, 420);
    const berg = makeIceberg(rng(8, 20) + Math.hypot(spot.x, spot.z) * rng(0, 0.06), Math.random());
    berg.position.set(spot.x, waterY - 1, spot.z);
    berg.rotation.y = rng(0, Math.PI * 2);
    scene.add(berg);
}

// Static ice floes.
const floeMaterial = new THREE.MeshPhongMaterial({ color: 0xf4fbff, flatShading: true });
const floeGeometry = new THREE.IcosahedronGeometry(1, 0);
for (let k = 0; k < 90; k++) {
    const spot = randomSeaSpot(40, 300);
    const floe = new THREE.Mesh(floeGeometry, floeMaterial);
    floe.scale.set(rng(1.5, 6), rng(0.3, 1), rng(1.5, 6));
    floe.position.set(spot.x, waterY, spot.z);
    floe.rotation.y = rng(0, Math.PI * 2);
    scene.add(floe);
}

// ---- Ice blocks, presents and mystery boxes ----
// Each stores userData.dist, lane and size, which collision checks and the AI rely on.
const obs_count = 14;
const obstacles = [];

// Random number in [min, max). Used earlier in the file, which works because functions are hoisted.
function rng(min, max) {
    return Math.random() * (max - min) + min
}

const iceBlockGeometry = new THREE.BoxGeometry(1.5, 1.5, 1.5);
const iceBlockMaterial = new THREE.MeshPhongMaterial({ color: 0x60b9e8 });

function addIceBlock(x, y, z, dist, lane) {
    const block = new THREE.Mesh(iceBlockGeometry, iceBlockMaterial);
    block.position.set(x, y + 0.75, z);
    block.userData = { dist, lane, size: 1.5 };
    scene.add(block);
    obstacles.push(block);
}

for (let i = 0; i < obs_count; i++) {
    const dist = rng(40, track_length - 20);
    const lane = rng(-5.25, 5.25);
    const f = trackFrame(dist, lane);
    addIceBlock(f.x, f.y, f.z, dist, lane);
}

const presents = [];
const MAX_PRESENTS = 10;
const PRESENT_BOOST = 0.06;  // fraction of base speed gained per present

const presentWrap = new THREE.MeshPhongMaterial({ color: 0xe0334a });
const presentRibbon = new THREE.MeshPhongMaterial({ color: 0xffd166 });
const presentBoxGeometry = new THREE.BoxGeometry(1.1, 1.1, 1.1);
const presentRibbonAGeometry = new THREE.BoxGeometry(1.15, 1.15, 0.22);
const presentRibbonBGeometry = new THREE.BoxGeometry(0.22, 1.15, 1.15);
const presentBowGeometry = new THREE.OctahedronGeometry(0.3);

function addPresent(x, y, z, dist, lane) {
    const gift = new THREE.Group();
    gift.add(new THREE.Mesh(presentBoxGeometry, presentWrap));
    gift.add(new THREE.Mesh(presentRibbonAGeometry, presentRibbon));
    gift.add(new THREE.Mesh(presentRibbonBGeometry, presentRibbon));
    const bow = new THREE.Mesh(presentBowGeometry, presentRibbon);
    bow.position.y = 0.7;
    gift.add(bow);
    gift.scale.setScalar(1.7);
    gift.position.set(x, y, z);
    gift.userData = { dist, lane, size: 1.9, baseY: y };
    scene.add(gift);
    presents.push(gift);
}

// Spacing checks: true if something is within 6 units along and 3 across.
// They don't account for the wrap at the start line.
function nearIce(dist, lane) {
    return obstacles.some(b => Math.abs(b.userData.dist - dist) < 6 && Math.abs(b.userData.lane - lane) < 3);
}

// One present per ice block, not overlapping ice or other presents.
const PRESENT_COUNT = obs_count;
function nearPresent(dist, lane) {
    return presents.some(g => Math.abs(g.userData.dist - dist) < 6 && Math.abs(g.userData.lane - lane) < 3);
}

while (presents.length < PRESENT_COUNT) {
    const dist = rng(30, track_length - 50);
    const lane = rng(-4.5, 4.5);
    if (nearIce(dist, lane) || nearPresent(dist, lane)) continue;
    const f = trackFrame(dist, lane);
    addPresent(f.x, f.y + 1.1, f.z, dist, lane);
}

// Mystery boxes: rows of three across the track. Each box gives a random item and respawns later.
const mysteryBoxes = [];
const respawning = [];  // collected boxes waiting to return
const MYSTERY_ROWS = 3;
const MYSTERY_RESPAWN = 8;  // seconds

// Texture: "?" on a gradient, drawn on a canvas.
const mysteryCanvas = document.createElement('canvas');
mysteryCanvas.width = mysteryCanvas.height = 128;
const mysteryCtx = mysteryCanvas.getContext('2d');
const mysteryGradient = mysteryCtx.createLinearGradient(0, 0, 128, 128);
mysteryGradient.addColorStop(0, '#ff6ec7');
mysteryGradient.addColorStop(0.5, '#ffd166');
mysteryGradient.addColorStop(1, '#4cc9f0');
mysteryCtx.fillStyle = mysteryGradient;
mysteryCtx.fillRect(0, 0, 128, 128);
mysteryCtx.font = '700 96px system-ui, sans-serif';
mysteryCtx.textAlign = 'center';
mysteryCtx.textBaseline = 'middle';
mysteryCtx.lineWidth = 8;
mysteryCtx.strokeStyle = '#1b3a5c';
mysteryCtx.strokeText('?', 64, 70);
mysteryCtx.fillStyle = '#ffffff';
mysteryCtx.fillText('?', 64, 70);
const mysteryTexture = new THREE.CanvasTexture(mysteryCanvas);
mysteryTexture.colorSpace = THREE.SRGBColorSpace;

const mysteryGeometry = new THREE.BoxGeometry(1.6, 1.6, 1.6);
const mysteryMaterial = new THREE.MeshPhongMaterial({ map: mysteryTexture, emissive: 0x555555 });

function addMysteryBox(x, y, z, dist, lane) {
    const box = new THREE.Mesh(mysteryGeometry, mysteryMaterial);
    box.position.set(x, y, z);
    box.userData = { dist, lane, size: 1.6, baseY: y, respawn: 0 };
    scene.add(box);
    mysteryBoxes.push(box);
}

// True if any ice, present or mystery box is nearby.
function isCrowded(dist, lane) {
    return [obstacles, presents, mysteryBoxes].some(list =>
        list.some(b => Math.abs(b.userData.dist - dist) < 6 && Math.abs(b.userData.lane - lane) < 3));
}

const MYSTERY_LANES = [-3.5, 0, 3.5];
// One row per equal section of the lap, randomly placed within the middle of that section.
const MYSTERY_SPAN = track_length / MYSTERY_ROWS;
const MYSTERY_JITTER = 0.3;  // maximum offset from the section centre, as a fraction of its length
for (let row = 0; row < MYSTERY_ROWS; row++) {
    let dist;
    do {
        dist = (row + 0.5 + rng(-MYSTERY_JITTER * 1000, MYSTERY_JITTER * 1000) / 1000) * MYSTERY_SPAN;
    } while (dist < 60 || dist > track_length - 60 || MYSTERY_LANES.some(lane => isCrowded(dist, lane)));  // also keep clear of the start line
    for (const lane of MYSTERY_LANES) {
        const f = trackFrame(dist, lane);
        addMysteryBox(f.x, f.y + 1.3, f.z, dist, lane);
    }
}

// ---- Particle bursts ----
// Shards are moved and removed in animate.
const shards = [];
const shardGeometry = new THREE.TetrahedronGeometry(0.25);
const iceShardMaterial = new THREE.MeshPhongMaterial({ color: 0xbfe8ff, emissive: 0x4aa6e0 });
const giftShardMaterial = new THREE.MeshPhongMaterial({ color: 0xffd166, emissive: 0xaa8800 });
const snowShardMaterial = new THREE.MeshPhongMaterial({ color: 0xffffff, emissive: 0x7a9ab8 });
const fishShardMaterial = new THREE.MeshPhongMaterial({ color: 0x7fd8ff, emissive: 0x2a8ac0 });
const mysteryShardMaterial = new THREE.MeshPhongMaterial({ color: 0xff6ec7, emissive: 0xaa2277 });
function spawnBurst(position, material, count) {
    for (let k = 0; k < count; k++) {
        const shard = new THREE.Mesh(shardGeometry, material);
        shard.position.copy(position);
        shard.userData = { vel: new THREE.Vector3(rng(-6, 6), rng(3, 9), rng(-6, 6)), life: 0.8 };
        scene.add(shard);
        shards.push(shard);
    }
}

// ---- HUD ----
// Each *Shown variable caches the displayed value so the DOM is only updated on change.
const pres = document.createElement('div');  // present count
pres.style.cssText = 'position:fixed;top:14px;left:18px;font:700 26px/1.3 system-ui,sans-serif;color:#fff;' +
    'text-shadow:0 2px 6px rgba(0,40,80,.7);pointer-events:none';
document.body.appendChild(pres);
let presShown = -1;

const laps = document.createElement('div');
laps.style.cssText = 'position:fixed;top:14px;right:18px;font:700 26px/1.3 system-ui,sans-serif;color:#fff;' +
    'text-shadow:0 2px 6px rgba(0,40,80,.7);pointer-events:none';
document.body.appendChild(laps);
let lapsShown = -1;

const itemBox = document.createElement('div');
itemBox.style.cssText = 'position:fixed;top:54px;left:18px;font:700 22px/1.3 system-ui,sans-serif;color:#fff;' +
    'text-shadow:0 2px 6px rgba(0,40,80,.7);pointer-events:none';
document.body.appendChild(itemBox);
let itemShown = '';

const points = document.createElement('div');
points.style.cssText = 'position:fixed;top:54px;right:18px;font:700 22px/1.3 system-ui,sans-serif;color:#fff;' +
    'text-shadow:0 2px 6px rgba(0,40,80,.7);pointer-events:none';
document.body.appendChild(points);
let pointsShown = -1;

// Finish line strip.
const finish = new THREE.Mesh(
    new THREE.PlaneGeometry(track_width, 1),
    new THREE.MeshBasicMaterial({ color: 0xffd166, side: THREE.DoubleSide })
);
const finishFrame = trackFrame(track_length, 0);
finish.rotation.set(-Math.PI / 2, 0, headingOf(finishFrame.dir));
finish.position.set(finishFrame.x, finishFrame.y - 0.07, finishFrame.z);
scene.add(finish);


// ---- Christmas trees ----
// Geometry and materials are shared between trees.
const treeGreen = new THREE.MeshPhongMaterial({ color: 0x146b34 });
const trunkBrown = new THREE.MeshPhongMaterial({ color: 0x754321 });
const bulbColors = [0xff3333, 0xffff44, 0x44aaff];
const bulbGeometry = new THREE.SphereGeometry(0.18, 8, 8);
const glowGeometry = new THREE.SphereGeometry(0.4, 8, 8);
const trunkGeometry = new THREE.CylinderGeometry(0.25, 0.3, 2.0, 8);
const leafGeometries = [0, 1, 2].map(i => new THREE.ConeGeometry(1.4 - i * 0.3, 2, 8));
const bulbMaterials = bulbColors.map(color => new THREE.MeshBasicMaterial({ color }));
const glowMaterials = bulbColors.map(color => new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity: 0.2,
    blending: THREE.AdditiveBlending,
    depthWrite: false
}));
// withLight adds a real point light at bulb number lightIndex.
function createTree(withLight = false, lightIndex = 0) {
    const tree = new THREE.Group();
    const trunk = new THREE.Mesh(trunkGeometry, trunkBrown);
    trunk.position.y = 0.6;
    tree.add(trunk);
    for (let i = 0; i < 3; i++) {
        const leaves = new THREE.Mesh(leafGeometries[i], treeGreen);
        leaves.position.y = 1.8 + i*0.85;
        tree.add(leaves);
    }


    const heights = [1.15, 2.0, 2.9];
    const radii = [1.16, 0.93, 0.68];
    const angles = [0, 0.9, -0.8];
    const bulbs = [];
    for (let i = 0; i < 3; i++) {
        const bulb = new THREE.Mesh(bulbGeometry, bulbMaterials[i]);
        bulb.position.set(Math.sin(angles[i]) * radii[i], heights[i], Math.cos(angles[i]) * radii[i]);
        const glow = new THREE.Mesh(glowGeometry, glowMaterials[i]);
        bulb.add(glow);
        tree.add(bulb);
        bulbs.push(bulb);
    }
    if (withLight) {
    const light = new THREE.PointLight(bulbColors[lightIndex],110,35);
    light.position.copy(bulbs[lightIndex].position);
    tree.add(light);
}
    tree.scale.setScalar(rng(1.6, 2.2));
    tree.rotation.y = rng(0, Math.PI * 2);
    scene.add(tree);
    return tree;
}

// Trees on both sides of the track. A downward ray finds the ground height; underwater spots are skipped.
const treeRaycaster = new THREE.Raycaster();
const down = new THREE.Vector3(0, -1, 0);

snow.updateMatrixWorld(true);

for (let i = 0; i < 15; i++) {
    const dist = (i / 15) * track_length;

    for (const side of [-1, 1]) {
        const f = trackFrame(dist, side * (track_width / 2 + 9));

        treeRaycaster.set(
            new THREE.Vector3(f.x, 500, f.z),
            down
        );

        const hits = treeRaycaster.intersectObject(snow);

        if (hits.length > 0 && hits[0].point.y > waterY) {
            // Only two trees get lights.
            const withLight = (i === 0 && side === -1) ||
                              (i === 8 && side === 1);

            const tree = createTree(withLight, side === -1? 0 : 2);
            tree.position.copy(hits[0].point);
        }
    }
}

// ---- Gift pile at the finish line ----
// Hidden until partway through the final lap; scatters when a penguin hits it (see animate).
const giftPile = new THREE.Group();
const giftRibbonMaterial = new THREE.MeshPhongMaterial({ color: 0xffd700 });
function createGift(x, y, z, size, color) {
    const gift = new THREE.Group();
    const box = new THREE.Mesh(
        new THREE.BoxGeometry(size, size, size),
        new THREE.MeshPhongMaterial({ color: color })
    );
    gift.add(box);
    const ribbon1 = new THREE.Mesh(
        new THREE.BoxGeometry(size*0.15, size*1.02, size*1.02),
        giftRibbonMaterial
    );
    const ribbon2 = new THREE.Mesh(
        new THREE.BoxGeometry(size*1.02, size*1.02, size*0.15),
        giftRibbonMaterial
    );
    gift.add(ribbon1);
    gift.add(ribbon2);
    gift.position.set(x, y + size/2, z);
    gift.userData.groundY = size/2;  // resting height after scattering
    giftPile.add(gift);
}


createGift(-3.6, 0, 0, 2.4, 0xff0000);
createGift(-1.2, 0, 0, 2.4, 0x00aa00);
createGift(1.2, 0, 0, 2.4, 0x3366ff);
createGift(3.6, 0, 0, 2.4, 0xff8800);
createGift(-2.4, 2.4, 0, 2.2, 0xff66aa);
createGift(0, 2.4, 0, 2.2, 0x00ccaa);
createGift(2.4, 2.4, 0, 2.2, 0xaa44ff);
createGift(-1.1, 4.6, 0, 2.0, 0xffdd00);
createGift(1.1, 4.6, 0, 2.0, 0xff4444);

createGift(0, 6.6, 0, 1.8, 0x33aa44);
giftPile.position.set(finishFrame.x, finishFrame.y, finishFrame.z);
giftPile.rotation.y = headingOf(finishFrame.dir);
scene.add(giftPile);
giftPile.visible = false;
giftPile.userData = {dist: track_length, lane: 0,size: 9};  // used by findCollision
let giftPileHit = false;


const christmasLight = new THREE.PointLight(0xffdd88, 50, 30);

christmasLight.position.set(finishFrame.x, finishFrame.y + 7, finishFrame.z);

scene.add(christmasLight);
christmasLight.visible = false;

// ---- Penguins ----
// Builds an upright penguin facing -z. Its matrix is set manually by updatePenguinMatrix.
function createPenguin(color) {
    const penguin = new THREE.Group();
    const black = new THREE.MeshPhongMaterial({ color });
    const white = new THREE.MeshPhongMaterial({ color: 0xffffff });
    const orange = new THREE.MeshPhongMaterial({ color: 0xffa533 });
    const body = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), black);
    body.scale.set(0.65, 1.0, 0.65);
    body.position.y = 1;
    penguin.add(body);
    const belly = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), white);
    belly.scale.set(0.48, 0.7, 0.12);
    belly.position.set(0, 0.95, -0.58);
    penguin.add(belly);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.48, 16, 12), black);
    head.position.set(0, 2.0, 0);
    penguin.add(head);

    for (const x of [-0.20, 0.20]) {
        const eye = new THREE.Mesh(new THREE.SphereGeometry(0.09, 10, 8), white);
        eye.position.set(x, 2.10, -0.41);
        penguin.add(eye);
    }

    const beak = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.4, 8), orange);
    beak.rotation.x = -Math.PI / 2;
    beak.position.set(0, 1.91, -0.55);
    penguin.add(beak);

    penguin.userData.wings = [];
    for (const side of [-1, 1]) {
        const wing = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8), black);
        wing.geometry.translate(0, -1, 0);
        wing.scale.set(0.20, 0.48, 0.25);
        wing.position.set(side * 0.70, 1.58, 0);
        wing.userData.side = side;
        penguin.add(wing);
        penguin.userData.wings.push(wing);
    }

    scene.add(penguin);
    penguin.matrixAutoUpdate = false;
    return penguin;
}

// Index 0 is the player; the others are computer controlled.
const AI_COUNT = 4;
const PLAYER_SPEED = 18;  // base units per second
const PLAYER_BOOST = 13;  // added while up is held
const AI_FASTER = [1, 3];  // range added to each AI's base speed
const penguinColors = [0x181818, 0x314a8a, 0x6a3c75, 0x8a3a31, 0x2f6b4f];

// Starting grid, one [lane, row] per penguin.
const GRID_SLOTS = [[0, 0], [-2.5, 0], [2.5, 0], [-1.25, 1], [1.25, 1]];
const GRID_ROW_GAP = 2.7;
const penguins = [];
for (let i = 0; i <= AI_COUNT; i++) {
    const [lane, row] = GRID_SLOTS[i];
    const speed = i === 0 ? PLAYER_SPEED : PLAYER_SPEED + rng(...AI_FASTER);
    const penguin = {
        mesh: createPenguin(penguinColors[i]), dist: 8 - row * GRID_ROW_GAP, lane,
        speed, vel: speed, flap: i * 2, slope: 0, spin: 0, spinning: false, roll: 0, rolling: false,
        rollCooldown: 0, presents: 0, item: null, itemDelay: 0, itemAge: 0, boost: 0, shield: 0, frozen: 0, laps: 1, points: 0
    };
    // AI-only state.
    if (i > 0) {
        penguin.ai = true;
        penguin.skill = 0.9 - (i - 1) * 0.05;  // chance to react to a hazard (0.9 down to 0.75)
        penguin.seen = new Set();  // ice it has already decided about
        penguin.noticed = new Map();  // bombs and snowballs it has already assessed
    }
    penguins.push(penguin);
}

// Shield and freeze visuals are separate from the penguin group, so snowball rays don't hit them
// and they don't inherit its spin or roll.
const shieldGeometry = new THREE.SphereGeometry(1, 20, 14);
const shieldMaterial = new THREE.MeshPhongMaterial({
    color: 0x9fe8ff, transparent: true, opacity: 0.3, shininess: 100, specular: 0xffffff, depthWrite: false
});
const frozenGeometry = new THREE.BoxGeometry(2.3, 1.9, 3.4);
const frozenMaterial = new THREE.MeshPhongMaterial({
    color: 0xaee6ff, transparent: true, opacity: 0.55, shininess: 90, specular: 0xffffff, depthWrite: false
});
for (const p of penguins) {
    p.lastDist = p.dist;  // previous position, for stopAtPenguins
    p.lastLane = p.lane;
    p.mesh.userData.owner = p;  // maps a ray hit back to its penguin
    p.targets = penguins.filter(q => q !== p).map(q => q.mesh);  // meshes p's snowballs can hit
    p.shieldMesh = new THREE.Mesh(shieldGeometry, shieldMaterial);
    p.shieldMesh.scale.set(1.3, 1.2, 2.0);
    p.iceMesh = new THREE.Mesh(frozenGeometry, frozenMaterial);
    for (const effect of [p.shieldMesh, p.iceMesh]) {
        effect.rotation.order = 'YXZ';  // heading first, then slope
        effect.visible = false;
        scene.add(effect);
    }
}

const player = penguins[0];
// ---- Winner banner and restart button ----
// The banner is attached to the camera so it stays on screen.
const victoryCanvas = document.createElement('canvas');
victoryCanvas.width = 1024;
victoryCanvas.height = 256;
const victoryCtx = victoryCanvas.getContext('2d');
const victoryTexture = new THREE.CanvasTexture(victoryCanvas);
const victoryScreen = new THREE.Mesh(
    new THREE.PlaneGeometry(5, 1.25),
    new THREE.MeshBasicMaterial({map: victoryTexture,transparent: true,depthTest: false}));
victoryScreen.position.set(0, 0, -6);
victoryScreen.renderOrder = 999;
victoryScreen.visible = false;
camera.add(victoryScreen);
scene.add(camera);  // needed for the camera's children to render
const penguinNames = ['Black', 'Blue', 'Purple', 'Red/Orange', 'Green'];
const restartButton = document.createElement('button');
restartButton.textContent = 'Play Again';
restartButton.hidden = true;
restartButton.onclick = function() {
    location.reload();
};
restartButton.style.position = 'fixed';
restartButton.style.top = '60%';
restartButton.style.left = '50%';
restartButton.style.transform = 'translateX(-50%)';
restartButton.style.zIndex = '1000';
document.body.appendChild(restartButton);

// ---- Place readout and minimap ----
const placeBox = document.createElement('div');
placeBox.style.cssText = 'position:fixed;bottom:18px;left:18px;font:800 54px/1 system-ui,sans-serif;color:#fff;' +
    'text-shadow:0 2px 8px rgba(0,40,80,.8);pointer-events:none';
document.body.appendChild(placeBox);
let placeShown = '';

const MAP_SIZE = 120;
const MAP_PAD = 10;
const miniMap = document.createElement('canvas');
miniMap.width = miniMap.height = MAP_SIZE;
miniMap.style.cssText = 'position:fixed;bottom:18px;right:18px;width:' + MAP_SIZE + 'px;height:' + MAP_SIZE + 'px;' +
    'background:rgba(10,30,60,.45);border:2px solid rgba(255,255,255,.55);border-radius:12px;pointer-events:none';
document.body.appendChild(miniMap);
const mapCtx = miniMap.getContext('2d');

// Fit the track into the map. The outline is drawn once to an offscreen canvas.
const mapPoints = [];
for (let i = 0; i < 200; i++) mapPoints.push(track_curve.getPointAt(i / 200));
const mapMin = { x: Infinity, z: Infinity };
const mapMax = { x: -Infinity, z: -Infinity };
for (const q of mapPoints) {
    mapMin.x = Math.min(mapMin.x, q.x); mapMax.x = Math.max(mapMax.x, q.x);
    mapMin.z = Math.min(mapMin.z, q.z); mapMax.z = Math.max(mapMax.z, q.z);
}
const mapScale = (MAP_SIZE - 2 * MAP_PAD) / Math.max(mapMax.x - mapMin.x, mapMax.z - mapMin.z);
// World x/z to minimap pixels, centred on the shorter axis.
const mapX = x => MAP_PAD + (x - mapMin.x) * mapScale + ((MAP_SIZE - 2 * MAP_PAD) - (mapMax.x - mapMin.x) * mapScale) / 2;
const mapY = z => MAP_PAD + (z - mapMin.z) * mapScale + ((MAP_SIZE - 2 * MAP_PAD) - (mapMax.z - mapMin.z) * mapScale) / 2;
const mapTrack = document.createElement('canvas');
mapTrack.width = mapTrack.height = MAP_SIZE;
{
    const c = mapTrack.getContext('2d');
    c.lineJoin = c.lineCap = 'round';
    c.beginPath();
    mapPoints.forEach((q, i) => (i ? c.lineTo(mapX(q.x), mapY(q.z)) : c.moveTo(mapX(q.x), mapY(q.z))));
    c.closePath();
    c.strokeStyle = 'rgba(255,255,255,.85)'; c.lineWidth = 5.5; c.stroke();
    c.strokeStyle = 'rgba(70,95,130,.95)'; c.lineWidth = 3; c.stroke();
    // start line marker
    const f = trackFrame(0, 0);
    c.fillStyle = '#ffd166';
    c.fillRect(mapX(f.x) - 3, mapY(f.z) - 3, 6, 6);
}

function drawMiniMap() {
    mapCtx.clearRect(0, 0, MAP_SIZE, MAP_SIZE);
    mapCtx.drawImage(mapTrack, 0, 0);
    for (let k = penguins.length - 1; k >= 0; k--) {  // reverse order draws the player on top
        const p = penguins[k];
        const f = trackFrame(p.dist, 0);
        mapCtx.beginPath();
        mapCtx.arc(mapX(f.x), mapY(f.z), k === 0 ? 5 : 3.8, 0, Math.PI * 2);
        mapCtx.fillStyle = '#' + penguinColors[k].toString(16).padStart(6, '0');
        mapCtx.fill();
        mapCtx.lineWidth = k === 0 ? 2 : 1.2;
        mapCtx.strokeStyle = '#fff';
        mapCtx.stroke();
    }
}

// ---- Scoring ----
const ICE_POINTS = 15;
const ICE_PENALTY = 10;
const PRES_POINTS = 5;
const SNOW_POINTS = 25;
const SNOW_PENALTY = 10;

// The player's position (1 = first). Also records finishing order, so it must run every frame.
let finishCount = 0;
function currentPlace() {
    for (const p of penguins) {
        if (p.laps >= TOTAL_LAPS && p.dist >= track_length && p.finishOrder === undefined) p.finishOrder = finishCount++;
    }
    const ahead = penguins.filter(p => p !== player && (p.finishOrder !== undefined
        ? player.finishOrder === undefined || p.finishOrder < player.finishOrder
        : player.finishOrder === undefined && raceProgress(p) > raceProgress(player))).length;
    return ahead + 1;
}
// ---- Input and intro state ----
const keys = { left: false, right: false, up: false };
const clock = new THREE.Clock();

// Before the race the camera flies around the track.
const INTRO_TIME = 10;  // seconds
let introTime = 0;
const introCenter = new THREE.Vector3();  // average of the track points
for (const s of shoreSpots) introCenter.add(s);
introCenter.divideScalar(shoreSpots.length);

function onKeyDown(event) {
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp'].includes(event.key)) {
        event.preventDefault();
    }
    if (event.key === 'ArrowLeft' || event.key.toLowerCase() === 'a') keys.left = true;
    if (event.key === 'ArrowRight' || event.key.toLowerCase() === 'd') keys.right = true;
    if (event.key === 'ArrowUp' || event.key.toLowerCase() === 'w') keys.up = true;

    // Enter skips the intro and starts the music.
    if (event.key === 'Enter') {
        introTime = INTRO_TIME;
        music.play();
    }

    if (event.key.toLowerCase() === 'e' && introTime >= INTRO_TIME) useItem(player);

    if (event.code === 'Space') {
        event.preventDefault();  // stop page scrolling
        if (introTime >= INTRO_TIME) startRoll(player);
    }
}

function onKeyUp(event) {
    if (event.key === 'ArrowLeft' || event.key.toLowerCase() === 'a') keys.left = false;
    if (event.key === 'ArrowRight' || event.key.toLowerCase() === 'd') keys.right = false;
    if (event.key === 'ArrowUp' || event.key.toLowerCase() === 'w') keys.up = false;
}

document.addEventListener('keydown', onKeyDown);
document.addEventListener('keyup', onKeyUp);
window.addEventListener('resize', onWindowResize);

function onWindowResize() {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
}


// Updates the penguin's world position, direction and slope from dist and lane.
function placeOnTrack(p) {
    const f = trackFrame(p.dist, p.lane);
    p.x = f.x; p.y = f.y; p.z = f.z; p.dir = f.dir; p.slope = f.slope;
}

// Builds the penguin's transform. Order matters. As applied to the model, from last call to first:
// lay it flat, centre it, roll it, spin it, tilt to the slope, turn to the heading, move into place.
const _step = new THREE.Matrix4();  // reused to avoid allocations
function updatePenguinMatrix(p) {
    const hop = Math.sin(p.roll / 2);  // lift so the roll clears the ground
    p.mesh.matrix.makeTranslation(p.x, p.y + hop, p.z)
        .multiply(_step.makeRotationY(headingOf(p.dir)))
        .multiply(_step.makeRotationX(Math.atan(p.slope)))
        .multiply(_step.makeRotationY(p.spin))
        .multiply(_step.makeTranslation(0, 0.7, 0))
        .multiply(_step.makeRotationX(-p.roll))
        .multiply(_step.makeTranslation(0, 0, 1.25))
        .multiply(_step.makeRotationX(-Math.PI / 2));
    p.mesh.matrixWorldNeedsUpdate = true;  // needed because matrixAutoUpdate is off
}

// Adds points, or subtracts them if deduct is true. Score never goes below 0.
function updatePoints(p, pointNum, deduct) {
    if (deduct === true) {
        if (p.points < pointNum) { p.points = 0; }
        else { p.points -= pointNum; }
    }
    else { p.points += pointNum; }
}

// Returns the first item in `things` overlapping penguin p, or null.
// Compares track coordinates (dist, lane), so the hitbox doesn't change with track direction.
function findCollision(p, things) {
    for (const thing of things) {
        const { dist, lane, size } = thing.userData;
        if (Math.abs(alongGap(dist, p.dist)) < (PENGUIN_LENGTH + size) / 2 && Math.abs(lane - p.lane) < (PENGUIN_WIDTH + size) / 2) return thing;
    }
    return null;
}

// Starts a forward roll, which protects against spin-outs.
function startRoll(p) {
    if (p.rolling || p.spinning || p.rollCooldown > 0 || p.frozen > 0) return;
    p.rolling = true;
    p.roll = 0;
}

// Penalty for being hit: spin, lose a present, drop to minimum speed.
// Ignored while rolling, spinning or frozen.
function spinOut(p) {
    if (p.rolling || p.spinning || p.frozen > 0) return;
    p.spinning = true;
    p.spin = 0;
    p.presents = Math.max(0, p.presents - 1);
    p.vel = 4.5;
}

// The block always breaks. Rolling earns points; otherwise points are deducted.
function hitIce(p, block) {
    scene.remove(block);
    obstacles.splice(obstacles.indexOf(block), 1);
    spawnBurst(block.position, iceShardMaterial, 12);
    
    if (p.rolling === true) { updatePoints(p, ICE_POINTS, false); }
    else { updatePoints(p, ICE_PENALTY, true); }
    
    spinOut(p);
}

// Collecting a present raises cruising speed and score without interrupting movement.
function collectPresent(p, gift) {
    scene.remove(gift);
    presents.splice(presents.indexOf(gift), 1);
    spawnBurst(gift.position, giftShardMaterial, 8);
    p.presents = Math.min(MAX_PRESENTS, p.presents + 1);
    updatePoints(p, PRES_POINTS, false);
}

// ---- Penguin-to-penguin blocking ----
// Each penguin is a rectangle in track coordinates. Only the moving penguin is repositioned;
// the one it hits is left where it is. Width includes the flapping flippers.
const PENGUIN_LENGTH = 2.6;
const PENGUIN_WIDTH = 2.5;
const TOUCH = 0.0001;  // tolerance so touching doesn't count as overlap

// Signed distance from b to a along the loop, taking the shorter way round.
function alongGap(a, b) {
    const gap = a - b;
    if (gap > track_length / 2) return gap - track_length;
    if (gap < -track_length / 2) return gap + track_length;
    return gap;
}

function overlapping(along, side) {
    return Math.abs(along) < PENGUIN_LENGTH - TOUCH && Math.abs(side) < PENGUIN_WIDTH - TOUCH;
}

// Resolves overlaps after p moves. The previous position shows which side it came from.
function stopAtPenguins(p, prevDist, prevLane) {
    if (p.dist >= track_length) return;  // finished penguins don't block

    for (let pass = 0; pass < 2; pass++) {  // second pass catches overlaps created by the first
        for (const q of penguins) {
            if (q === p || q.dist >= track_length) continue;
            const along = alongGap(p.dist, q.dist);
            const side = p.lane - q.lane;
            if (!overlapping(along, side)) continue;

            // Block along whichever axis was clear before this move.
            const prevAlong = alongGap(prevDist, q.dist);
            const prevSide = prevLane - q.lane;
            const alongWasClear = Math.abs(prevAlong) >= PENGUIN_LENGTH - TOUCH;
            const sideWasClear = Math.abs(prevSide) >= PENGUIN_WIDTH - TOUCH;
            let stopAlong;
            if (alongWasClear !== sideWasClear) stopAlong = alongWasClear;
            else stopAlong = PENGUIN_LENGTH - Math.abs(along) < PENGUIN_WIDTH - Math.abs(side);  // corner hit: use the shallower overlap

            if (!stopAlong) {
                const laneBefore = p.lane;
                const sideDir = (sideWasClear ? prevSide : side) >= 0 ? 1 : -1;
                p.lane = THREE.MathUtils.clamp(q.lane + sideDir * PENGUIN_WIDTH, -5, 5);
                if (!overlapping(along, p.lane - q.lane)) continue;
                p.lane = laneBefore;  // no room sideways, so block along the track
            }

            const alongDir = (alongWasClear ? prevAlong : along) >= 0 ? 1 : -1;
            let stopped = q.dist + alongDir * PENGUIN_LENGTH;
            if (stopped < 0) stopped += track_length;
            else if (stopped > track_length) stopped = track_length;
            p.dist = stopped;
            if (alongDir < 0) p.vel = Math.min(p.vel, q.vel);  // rear-end hit: can't exceed the other's speed
        }
    }
}

// ---- AI tuning ----
// "Rubber-banding": AI penguins speed up when behind the player and are capped when ahead.
const AI_DIFFICULTY = 1;  // scales catch-up speed; 0 disables it
const RUBBER_RANGE = 120;  // lead at which the speed cap is tightest
const CATCHUP_START = 15;  // distance behind where catch-up begins
const CATCHUP_FULL = 80;  // distance behind that triggers a full chase
const CATCHUP_PATIENCE = 8;  // seconds behind that also triggers a chase
const RUBBER_CATCHUP = 22;  // maximum extra speed
const RUBBER_LEAD_NEAR = 8;  // cap above player cruising speed when just ahead
const RUBBER_LEAD_FAR = 3;  // cap above it when far ahead
const AI_LOOKAHEAD = 12;  // hazard lookahead, plus 0.9 * speed
const AI_ICE_CLEARANCE = 2.2;  // lane gap to pass ice
const AI_BOMB_CLEARANCE = 4;  // lane gap to pass a bomb
const AI_DODGE_RATE = 12;  // sideways speed

// Total distance raced, including completed laps.
function raceProgress(p) {
    return (p.laps - 1) * track_length + p.dist;
}

// Extra speed for an AI that is behind the player. A "chase" lasts until it draws level.
function aiBoost(p, dt = 0) {
    if (player.laps >= TOTAL_LAPS && player.dist >= track_length) return 0;
    const behind = raceProgress(player) - raceProgress(p);
    if (behind <= 0) { p.chasing = false; p.behindTime = 0; }
    else {
        p.behindTime = (p.behindTime || 0) + dt;
        if (behind >= CATCHUP_FULL || p.behindTime >= CATCHUP_PATIENCE) p.chasing = true;
    }
    if (p.chasing) return RUBBER_CATCHUP * AI_DIFFICULTY;
    const pull = THREE.MathUtils.clamp((behind - CATCHUP_START) / (CATCHUP_FULL - CATCHUP_START), 0, 1);
    return pull * RUBBER_CATCHUP * AI_DIFFICULTY;
}

// Speed cap for an AI that is ahead, so the player can catch it using the up key.
function aiSpeedCeiling(p) {
    if (player.laps >= TOTAL_LAPS && player.dist >= track_length) return Infinity;
    const lead = raceProgress(p) - raceProgress(player);
    if (lead <= 0) return Infinity;
    const pull = Math.min(1, lead / RUBBER_RANGE);
    return player.speed * (1 + PRESENT_BOOST * player.presents) + RUBBER_LEAD_NEAR + (RUBBER_LEAD_FAR - RUBBER_LEAD_NEAR) * pull;
}

// Lane of the best reachable item in `list` within `range`, or null. Skips items near ice.
function bestPickup(p, list, range) {
    let best = null, bestScore = Infinity;
    for (const thing of list) {
        const ahead = alongGap(thing.userData.dist, p.dist);
        if (ahead <= 0 || ahead > range || nearIce(thing.userData.dist, thing.userData.lane)) continue;
        const score = ahead + 5 * Math.abs(thing.userData.lane - p.lane);  // prefers close items in a similar lane
        if (score < bestScore) { best = thing; bestScore = score; }
    }
    return best ? best.userData.lane : null;
}

// Target lane: line up a snowball shot, else seek a mystery box (if empty-handed), else a present.
function aiPickupLane(p) {
    if (p.item === 'snowball') {
        const ahead = nearestAhead(p);
        if (ahead && alongGap(ahead.dist, p.dist) < 60) return ahead.lane;
    }
    if (!p.item) {
        const lane = bestPickup(p, mysteryBoxes, 70);
        if (lane !== null) return lane;
    }
    return bestPickup(p, presents, 45);
}

// Moves p sideways until it is `clearance` away from `lane`.
function dodgeAround(p, lane, clearance, dt) {
    const offset = p.lane - lane;
    if (Math.abs(offset) >= clearance) return;
    let away = offset === 0 ? (lane <= 0 ? 1 : -1) : Math.sign(offset);
    if (Math.abs(lane + away * clearance) > 5) away = -away;  // too close to the edge, so pass the other side
    p.lane += away * AI_DODGE_RATE * dt;
}

// True if another penguin's snowball is behind p, within `reach`, and likely to hit.
function snowballIncoming(p, s, reach) {
    const behind = alongGap(p.dist, s.dist);
    const aimedAtP = s.target ? s.target === p : Math.abs(s.lane - p.lane) < 1.6;
    return s.owner !== p && aimedAtP && behind > 0 && behind < reach;
}

// Per-frame AI: steering, dodging, rolling and item use. Later steering can override earlier.
function aiDrive(p, dt) {
    const lane = aiPickupLane(p);
    if (lane !== null) p.lane += THREE.MathUtils.clamp(lane - p.lane, -6 * dt, 6 * dt);

    // Steer around a penguin directly ahead.
    for (const q of penguins) {
        const ahead = alongGap(q.dist, p.dist);
        if (q !== p && q.dist < track_length && ahead > 0 && ahead < 10 && Math.abs(q.lane - p.lane) < PENGUIN_WIDTH) {
            const away = p.lane === q.lane ? (q.lane <= 0 ? 1 : -1) : Math.sign(p.lane - q.lane);
            p.lane += away * 8 * dt;
        }
    }

    // Avoid ice and landed bombs.
    const look = AI_LOOKAHEAD + p.vel * 0.9;
    for (const block of obstacles) {
        const ahead = alongGap(block.userData.dist, p.dist);
        if (ahead > 0 && ahead < look) dodgeAround(p, block.userData.lane, AI_ICE_CLEARANCE, dt);
    }
    for (const bomb of bombs) {
        const s = bomb.userData;
        const ahead = alongGap(s.dist, p.dist);
        if (s.owner === p || s.flight < BOMB_FLIGHT || ahead <= 0 || ahead > look) continue;
        if (!p.noticed.has(bomb)) p.noticed.set(bomb, Math.random() < p.skill);
        if (p.noticed.get(bomb)) dodgeAround(p, s.lane, AI_BOMB_CLEARANCE, dt);
    }

    // Roll if ice or a snowball is about to hit. Each hazard gets one attempt.
    for (const block of obstacles) {
        const ahead = alongGap(block.userData.dist, p.dist);
        if (ahead > 0 && ahead < p.vel * 0.3 && Math.abs(block.userData.lane - p.lane) < 1.8 && !p.seen.has(block)) {
            p.seen.add(block);
            if (Math.random() < p.skill) startRoll(p);
        }
    }
    for (const ball of snowballs) {
        if (!p.noticed.has(ball) && snowballIncoming(p, ball.userData, ball.userData.target ? 16 : 9)) {
            p.noticed.set(ball, true);
            if (Math.random() < p.skill) startRoll(p);
        }
    }

    // Use the held item after a reaction delay, when aiWantsItem agrees.
    if (p.item) {
        p.itemAge += dt;
        p.itemDelay -= dt;
        if (p.itemDelay <= 0 && aiWantsItem(p)) useItem(p);
    }
}

// ---- Items ----
const ITEM_TYPES = ['snowball', 'snowball', 'rainbow', 'fish', 'bomb', 'shield'];  // repeated entry doubles snowball odds
const ITEM_LABELS = { snowball: '⚪ Snowball', rainbow: '🌈 Rainbow snowball', fish: '🐟 Fish', bomb: '🧊 Ice bomb', shield: '🫧 Bubble shield' };

const FISH_TIME = 3;  // seconds
const FISH_BOOST = 14;  // added to cruising speed
const SHIELD_TIME = 8;  // seconds; one hit also ends it
const FREEZE_TIME = 3;  // seconds
const SNOWBALL_SPEED = 55;  // units per second
const RAINBOW_SPEED = 45;  // speed without a target
const RAINBOW_CATCHUP = 40;  // minimum speed advantage over its target
const RAINBOW_CATCH_RADIUS = 1.6;  // distance that counts as a hit
const RAINBOW_STEER = 25;  // sideways speed
const SNOWBALL_HEIGHT = 1.0;  // height above the track
const BOMB_FLIGHT = 0.8;  // seconds in the air
const BOMB_SPEED = 32;  // forward speed in flight
const BOMB_ARC = 5;  // arc height
const BOMB_FUSE = 4;  // seconds from landing to detonation
const BOMB_TRIGGER = 3.5;  // proximity that detonates early
const BOMB_RADIUS = 12;  // freeze radius
const BLAST_TIME = 0.4;  // seconds the blast effect lasts

const burstAt = new THREE.Vector3();  // reused to avoid allocations

// Closest unfinished penguin ahead of p, or null.
function nearestAhead(p) {
    let nearest = null, nearestGap = Infinity;
    for (const q of penguins) {
        const gap = alongGap(q.dist, p.dist);
        if (q !== p && q.dist < track_length && gap > 0 && gap < nearestGap) {
            nearest = q;
            nearestGap = gap;
        }
    }
    return nearest;
}

// True if another penguin is within 50 units behind p in a similar lane.
function mineWouldHit(p) {
    return penguins.some(q => q !== p && q.dist < track_length && alongGap(p.dist, q.dist) > 0 && alongGap(p.dist, q.dist) < 50 && Math.abs(q.lane - p.lane) < 3);
}

// True if a snowball or landed bomb is about to hit p.
function aiThreatened(p) {
    if (snowballs.some(ball => snowballIncoming(p, ball.userData, 40))) return true;
    return bombs.some(bomb => {
        const s = bomb.userData, ahead = alongGap(s.dist, p.dist);
        return s.owner !== p && s.flight >= BOMB_FLIGHT && ahead > 0 && ahead < 14 && Math.abs(s.lane - p.lane) < AI_BOMB_CLEARANCE;
    });
}

// Decides whether now is a good time for the AI to use its item.
function aiWantsItem(p) {
    if (p.itemAge > 10) return true;  // don't hold an item forever
    const ahead = nearestAhead(p);
    const gap = ahead ? alongGap(ahead.dist, p.dist) : Infinity;
    if (p.item === 'snowball') return gap < 60 && Math.abs(ahead.lane - p.lane) < 1.5;
    if (p.item === 'rainbow') return gap < 120;
    if (p.item === 'bomb') return mineWouldHit(p);
    if (p.item === 'shield') return aiThreatened(p);
    return true;
}

// Takes the box, queues its respawn and gives p a random item.
function collectMysteryBox(p, box) {
    scene.remove(box);
    mysteryBoxes.splice(mysteryBoxes.indexOf(box), 1);
    box.userData.respawn = MYSTERY_RESPAWN;
    respawning.push(box);
    spawnBurst(box.position, mysteryShardMaterial, 10);
    p.item = ITEM_TYPES[Math.floor(Math.random() * ITEM_TYPES.length)];
    p.itemDelay = rng(1, 3);  // AI reaction time
    p.itemAge = 0;
}

// Uses p's held item. Shared by the player (E key) and the AI.
function useItem(p) {
    if (!p.item || p.frozen > 0 || p.dist >= track_length) return;
    const item = p.item;
    p.item = null;

    if (item === 'fish') {
        p.boost = FISH_TIME;
        p.vel += 8;  // immediate kick on top of the timed boost
        spawnBurst(burstAt.set(p.x, p.y + 1, p.z), fishShardMaterial, 10);
    }
    if (item === 'shield') p.shield = SHIELD_TIME;
    if (item === 'snowball') launchSnowball(p, false);
    if (item === 'rainbow') launchSnowball(p, true);
    if (item === 'bomb') throwBomb(p);
}

// Removes a shield after it absorbs a hit.
function popShield(p) {
    p.shield = 0;
    spawnBurst(burstAt.set(p.x, p.y + 1, p.z), iceShardMaterial, 14);
}

// Stops p and cancels any spin or roll.
function freeze(p) {
    p.frozen = FREEZE_TIME;
    p.spinning = false; p.spin = 0;
    p.rolling = false; p.roll = 0;
    p.vel = 0;
}

// Distance from a world point to the centre of penguin p.
function distanceToPenguin(point, p) {
    return Math.hypot(p.x - point.x, p.y + 0.7 - point.y, p.z - point.z);
}

// ---- Snowballs ----
// Normal ones travel straight along a lane. Rainbow ones home in on the penguin that was
// nearest ahead when thrown. Hits are found by casting a ray along each frame's movement,
// so a fast ball can't skip past a target.
const snowballs = [];
const snowballGeometry = new THREE.SphereGeometry(0.45, 12, 8);
const snowballMaterial = new THREE.MeshPhongMaterial({ color: 0xffffff, emissive: 0x7a9ab8 });
const snowRaycaster = new THREE.Raycaster();
const rayStep = new THREE.Vector3();
const nextSpot = new THREE.Vector3();

function launchSnowball(p, rainbow) {
    // Rainbow balls need their own material to change colour independently.
    const ball = new THREE.Mesh(snowballGeometry, rainbow ? new THREE.MeshPhongMaterial({ emissive: 0x333333 }) : snowballMaterial);
    const f = trackFrame(p.dist, p.lane);
    ball.position.set(f.x, f.y + SNOWBALL_HEIGHT, f.z);
    const target = rainbow ? nearestAhead(p) : null;
    ball.userData = { owner: p, dist: p.dist, lane: p.lane, rainbow, target, life: target ? 10 : rainbow ? 5 : 3 };  // life is in seconds; homing balls last longest
    scene.add(ball);
    snowballs.push(ball);
}

function removeSnowball(k) {
    const ball = snowballs[k];
    scene.remove(ball);
    if (ball.userData.rainbow) ball.material.dispose();  // free the per-ball material
    snowballs.splice(k, 1);
}

// Applies a hit: a shield absorbs it, otherwise lose points and spin out.
function snowballHit(p) {
    if (p.shield > 0) popShield(p);
    else {
        updatePoints(p, SNOW_PENALTY, true);
        spinOut(p);
    };
}

function updateSnowballs(dt) {
    for (const p of penguins) p.mesh.updateMatrixWorld(true);  // rays need current world matrices

    for (let k = snowballs.length - 1; k >= 0; k--) {
        const ball = snowballs[k], s = ball.userData;

        if (s.target) {
            // Home in without overshooting; reverses if it ends up past the target.
            const speed = Math.max(RAINBOW_SPEED, s.target.vel + RAINBOW_CATCHUP);
            const closing = THREE.MathUtils.clamp(alongGap(s.target.dist, s.dist), -speed * dt, speed * dt);
            s.dist += closing;
            const slide = THREE.MathUtils.clamp(s.target.lane - s.lane, -RAINBOW_STEER * dt, RAINBOW_STEER * dt);
            s.lane = THREE.MathUtils.clamp(s.lane + slide, -5, 5);
        } else {
            s.dist += (s.rainbow ? RAINBOW_SPEED : SNOWBALL_SPEED) * dt;
        }
        if (s.dist >= track_length) s.dist -= track_length;  // wrap around the loop
        else if (s.dist < 0) s.dist += track_length;
        const f = trackFrame(s.dist, s.lane);
        nextSpot.set(f.x, f.y + SNOWBALL_HEIGHT, f.z);

        // Cast from the current position to the next one.
        rayStep.subVectors(nextSpot, ball.position);
        const reach = rayStep.length();
        if (reach === 0) continue;
        snowRaycaster.set(ball.position, rayStep.divideScalar(reach));
        snowRaycaster.far = reach;
        const penguinHit = snowRaycaster.intersectObjects(s.owner.targets, true)[0];  // excludes the thrower
        const iceHit = snowRaycaster.intersectObjects(obstacles)[0];
        const penguinReach = penguinHit ? penguinHit.distance : Infinity;
        const iceReach = iceHit ? iceHit.distance : Infinity;

        if (penguinReach < Infinity || iceReach < Infinity) {
            
            
            if (penguinReach <= iceReach) {  // whichever is nearer gets hit
                let part = penguinHit.object;
                while (!part.userData.owner) part = part.parent;  // walk up to the penguin group
                if (part.userData.owner.shield === 0) { updatePoints(s.owner, SNOW_POINTS, false); }
                snowballHit(part.userData.owner);
                spawnBurst(penguinHit.point, snowShardMaterial, 10);
                
            } else {
                spawnBurst(iceHit.point, snowShardMaterial, 6);  // ice stops the ball but survives
            }
            removeSnowball(k);
            continue;
        }

        // Fallback for homing balls that start inside the target, where the ray can miss.
        if (s.target && distanceToPenguin(nextSpot, s.target) < RAINBOW_CATCH_RADIUS) {
            if (s.target.shield === 0) { updatePoints(s.owner, SNOW_POINTS, false); }
            snowballHit(s.target);
            spawnBurst(nextSpot, snowShardMaterial, 10);
            removeSnowball(k);
            continue;
        }

        ball.position.copy(nextSpot);
        if (s.rainbow) ball.material.color.setHSL((clock.elapsedTime * 2) % 1, 1, 0.6);
        s.life -= dt;
        if (s.life <= 0) removeSnowball(k);
    }
}

// ---- Ice bombs ----
// Lobbed forward, then detonate on a timer or when another penguin gets close.
// The blast affects everyone in range except the thrower; shields absorb it.
const bombs = [];
const blasts = [];
const bombGeometry = new THREE.IcosahedronGeometry(0.7, 1);
const bombMaterial = new THREE.MeshPhongMaterial({ color: 0x7fd0ff, emissive: 0x2a7ab0, flatShading: true });
const blastGeometry = new THREE.SphereGeometry(1, 20, 14);

function throwBomb(p) {
    const bomb = new THREE.Mesh(bombGeometry, bombMaterial);
    const f = trackFrame(p.dist, p.lane);
    bomb.position.set(f.x, f.y + 1, f.z);
    bomb.userData = { owner: p, dist: p.dist, lane: p.lane, flight: 0, fuse: BOMB_FUSE };
    scene.add(bomb);
    bombs.push(bomb);
}

// Detonates bombs[k].
function explodeBomb(k) {
    const bomb = bombs[k];
    for (const q of penguins) {
        if (q === bomb.userData.owner || distanceToPenguin(bomb.position, q) > BOMB_RADIUS) continue;
        if (q.shield > 0) popShield(q);
        else freeze(q);
    }
    spawnBurst(bomb.position, iceShardMaterial, 30);

    // Visual only: an expanding sphere. Each needs its own material to fade.
    const blast = new THREE.Mesh(blastGeometry, new THREE.MeshBasicMaterial({ color: 0x9fe0ff, transparent: true, opacity: 0.5, depthWrite: false }));
    blast.position.copy(bomb.position);
    blast.userData = { life: BLAST_TIME };
    scene.add(blast);
    blasts.push(blast);

    scene.remove(bomb);
    bombs.splice(k, 1);
}

function updateBombs(dt) {
    for (let k = bombs.length - 1; k >= 0; k--) {
        const bomb = bombs[k], s = bomb.userData;
        const flying = s.flight < BOMB_FLIGHT;
        if (flying) {
            s.flight = Math.min(BOMB_FLIGHT, s.flight + dt);
            s.dist += BOMB_SPEED * dt;
            if (s.dist >= track_length) s.dist -= track_length;
        }
        const f = trackFrame(s.dist, s.lane);
        const t = s.flight / BOMB_FLIGHT;  // 0 at throw, 1 on landing
        bomb.position.set(f.x, f.y + 0.7 + 4 * BOMB_ARC * t * (1 - t), f.z);  // parabolic arc
        bomb.rotation.y += 3 * dt;
        if (flying) continue;

        s.fuse -= dt;
        bomb.scale.setScalar(1 + 0.15 * Math.sin(clock.elapsedTime * 14));  // pulse while armed
        let trip = s.fuse <= 0;
        for (const q of penguins) {
            if (q !== s.owner && distanceToPenguin(bomb.position, q) < BOMB_TRIGGER) trip = true;
        }
        if (trip) explodeBomb(k);
    }
}

// Grows and fades blast spheres, then removes them.
function updateBlasts(dt) {
    for (let k = blasts.length - 1; k >= 0; k--) {
        const blast = blasts[k];
        blast.userData.life -= dt;
        const left = Math.max(0, blast.userData.life / BLAST_TIME);
        blast.scale.setScalar(BOMB_RADIUS * (1 - left) + 0.01);
        blast.material.opacity = 0.5 * left;
        if (blast.userData.life <= 0) {
            scene.remove(blast);
            blast.material.dispose();
            blasts.splice(k, 1);
        }
    }
}

// Positions a shield or ice mesh over p.
function placeAround(effect, p) {
    effect.position.set(p.x, p.y + 0.8, p.z);
    effect.rotation.set(Math.atan(p.slope), headingOf(p.dir), 0);
}

// Shows or hides p's shield and ice visuals.
function updatePenguinEffects(p) {
    const blink = Math.floor(clock.elapsedTime * 8) % 2 === 0;  // shield blinks in its last 1.5 seconds
    p.shieldMesh.visible = p.shield > 1.5 || (p.shield > 0 && blink);
    p.iceMesh.visible = p.frozen > 0;
    if (p.shieldMesh.visible) placeAround(p.shieldMesh, p);
    if (p.iceMesh.visible) placeAround(p.iceMesh, p);
}

// ---- Main loop ----
const TOTAL_LAPS = 2;
let giftDelay = 5;  // seconds into the final lap before the gift pile appears
const chasePos = new THREE.Vector3();
const chaseLook = new THREE.Vector3();

function animate() {
    requestAnimationFrame(animate);
    const dt = Math.min(clock.getDelta(), 0.05);  // capped so a stall doesn't cause a huge step
    if (introTime < INTRO_TIME) introTime += dt;
    const racing = introTime >= INTRO_TIME;

    // Player steering.
    const canSteer = racing && player.frozen <= 0;
    if (canSteer && keys.left) player.lane -= 12 * dt;
    if (canSteer && keys.right) player.lane += 12 * dt;

    // Update each penguin: timers, AI, speed, movement.
    for (let i = 0; i < penguins.length; i++) {
        const p = penguins[i];

        // Spin and roll each take 0.5 seconds.
        if (p.spinning) {
            p.spin += (Math.PI * 2 / 0.5) * dt;
            if (p.spin >= Math.PI * 2) {
                p.spin = 0;
                p.spinning = false;
            }
        }
        if (p.rolling) {
            p.roll += (Math.PI * 2 / 0.5) * dt;
            if (p.roll >= Math.PI * 2) {
                p.roll = 0;
                p.rolling = false;
                p.rollCooldown = 0.8;
            }
        }
        p.rollCooldown = Math.max(0, p.rollCooldown - dt);

        // Item timers. `frozen` is read before its timer is reduced.
        p.boost = Math.max(0, p.boost - dt);
        p.shield = Math.max(0, p.shield - dt);
        const frozen = p.frozen > 0;
        p.frozen = Math.max(0, p.frozen - dt);

        if (racing && p.ai && !frozen) aiDrive(p, dt);
        p.lane = THREE.MathUtils.clamp(p.lane, -5, 5);

        // Cruising speed = base speed with present bonus, plus player or AI boost, capped for leading AI.
        let cruise = p.speed * (1 + PRESENT_BOOST * p.presents) + (i === 0 ? (keys.up ? PLAYER_BOOST : 0) : p.ai ? aiBoost(p, racing ? dt : 0) : 0);
        if (p.ai) cruise = Math.min(cruise, aiSpeedCeiling(p));
        const target = cruise + (p.boost > 0 ? FISH_BOOST : 0);
        const gravity = p.slope < 0 ? 75 : 30;  // slope affects downhill more than uphill
        if (racing && !frozen) {
            p.vel += (-p.slope * gravity + (target - p.vel) * 0.8) * dt;  // slope force plus easing toward the target speed
            p.vel = Math.max(p.vel, 4.5);  // minimum speed
        }

        // Flipper animation, faster at higher speed.
        if (!frozen) p.flap += (6 + (racing ? p.vel : 0) * 1.2) * dt;
        for (const wing of p.mesh.userData.wings) {
            wing.rotation.z = wing.userData.side * (0.25 + 0.3 * Math.sin(p.flap));
        }

        // Advance and handle lap completion. On the last lap dist stays at track_length.
        if (racing && !frozen) {
            p.dist = Math.min(track_length, p.dist + p.vel * dt);
            if (p.dist === track_length && p.laps < TOTAL_LAPS) {
                p.laps++;
                p.dist = 0;
            }
        }
        stopAtPenguins(p, p.lastDist, p.lastLane);
        p.lastDist = p.dist;
        p.lastLane = p.lane;
        placeOnTrack(p);

        updatePenguinMatrix(p);
    }

    // Pickups and ice. Penguin blocking was handled above.
    for (const p of penguins) {
        const block = findCollision(p, obstacles);
        if (block) hitIce(p, block);

        const gift = findCollision(p, presents);
        if (gift) collectPresent(p, gift);

        if (!p.item) {
            const box = findCollision(p, mysteryBoxes);
            if (box) collectMysteryBox(p, box);
        }
    }

    // Projectiles and effects.
    updateSnowballs(dt);
    updateBombs(dt);
    updateBlasts(dt);
    for (const p of penguins) updatePenguinEffects(p);

    // Animate pickups, respawn mystery boxes and update shards.
    for (const gift of presents) {
        gift.rotation.y += 2 * dt;
        gift.position.y = gift.userData.baseY + Math.sin(clock.elapsedTime * 3 + gift.userData.dist) * 0.25;
    }
    for (const box of mysteryBoxes) {
        box.rotation.y += 1.5 * dt;
        box.position.y = box.userData.baseY + Math.sin(clock.elapsedTime * 3 + box.userData.dist) * 0.25;
    }
    for (let k = respawning.length - 1; k >= 0; k--) {
        const box = respawning[k];
        box.userData.respawn -= dt;
        if (box.userData.respawn <= 0) {
            scene.add(box);
            mysteryBoxes.push(box);
            respawning.splice(k, 1);
        }
    }
    for (let k = shards.length - 1; k >= 0; k--) {
        const shard = shards[k];
        shard.userData.vel.y -= 25 * dt;
        shard.position.addScaledVector(shard.userData.vel, dt);
        shard.userData.life -= dt;
        shard.scale.setScalar(Math.max(0, shard.userData.life / 0.8));
        if (shard.userData.life <= 0) {
            scene.remove(shard);
            shards.splice(k, 1);
        }
    }

    // HUD updates.
    if (player.presents !== presShown) {
        presShown = player.presents;
        pres.textContent = '🎁 ' + player.presents + ' / ' + MAX_PRESENTS;
    }
    
    const itemText = (player.item ? ITEM_LABELS[player.item] + '  [E]' : 'No item') + (player.frozen > 0 ? '  🥶 Frozen!' : '');
    if (itemText !== itemShown) {
        itemShown = itemText;
        itemBox.textContent = itemText;
    }
    
    if (player.points !== pointsShown) {
        pointsShown = player.points;
        points.textContent = 'Points: ' + player.points;
    }
    


    // Show the banner once someone finishes.
    const place = currentPlace();
    const winnerIndex = penguins.findIndex(p => p.finishOrder === 0);
    if (winnerIndex !== -1 && !victoryScreen.visible) {
        victoryCtx.fillStyle = 'rgba(0, 30, 70, 0.9)';
        victoryCtx.fillRect(0, 0, 1024, 256);
        victoryCtx.fillStyle = 'white';
        victoryCtx.font = 'bold 65px Arial';
        victoryCtx.textAlign = 'center';
        victoryCtx.textBaseline = 'middle';
        victoryCtx.fillText(penguinNames[winnerIndex] + ' Penguin Won!', 512, 128);
        victoryTexture.needsUpdate = true;
        victoryScreen.visible = true;
        restartButton.hidden = false;
    }

    const placeText = place + ['th', 'st', 'nd', 'rd'][place % 10 < 4 && (place < 11 || place > 13) ? place % 10 : 0];  // ordinal suffix: 1st, 2nd, 3rd, 4th...
    if (placeText !== placeShown) {
        placeShown = placeText;
        placeBox.textContent = placeText;
    }
    drawMiniMap();

    if (player.laps !== lapsShown) {
        lapsShown = player.laps;
        laps.textContent = '⭐ ' + player.laps + ' / ' + TOTAL_LAPS + ' Laps';
    }
    // Gift pile appears a few seconds into the player's final lap.
    if (player.laps === TOTAL_LAPS) giftDelay = Math.max(0, giftDelay - dt);
    giftPile.visible = player.laps === TOTAL_LAPS && giftDelay <= 0;
    christmasLight.visible = giftPile.visible;

    // First penguin to reach the pile sends the gifts flying.
    if (giftPile.visible && !giftPileHit) {
        for (const p of penguins) {
            if (p.laps === TOTAL_LAPS &&
                p.dist > track_length - 7 &&
                findCollision(p, [giftPile])) {
                giftPileHit = true;
                for (const gift of giftPile.children) {
                    gift.userData.vx = (Math.random() - 0.5) * 12;
                    gift.userData.vy = 3 + Math.random() * 5;
                    gift.userData.vz = (Math.random() - 0.5) * 12;
                    gift.userData.spin = (Math.random() - 0.5) * 6;
                }
                break;
            }
        }
    }

    // Simple gravity for scattered gifts until they land.
    if (giftPileHit) {
        for (const gift of giftPile.children) {
            const data = gift.userData;
            gift.position.x += data.vx*dt;
            gift.position.y += data.vy*dt;
            gift.position.z += data.vz*dt;
            gift.rotation.z += data.spin*dt;
            data.vy -= 18*dt;
            if (gift.position.y <= data.groundY) {
            gift.position.y = data.groundY; data.vy =0;
            data.vx = 0; data.vz = 0;data.spin = 0;
            }
        }
    }


  

    // Camera: follow behind the player, or run the intro fly-over.
    chasePos.set(player.x - player.dir.x * 15, player.y + 8, player.z - player.dir.z * 15);
    chaseLook.set(player.x + player.dir.x * 9, player.y + 1 + player.slope * 9, player.z + player.dir.z * 9);
    if (racing) {
        camera.position.lerp(chasePos, 0.1);
        camera.lookAt(chaseLook);
    } else {
        // Orbit while descending, then blend into the chase view over the last 30%.
        const t = introTime / INTRO_TIME;
        const ease = t * t * (3 - 2 * t);  // smoothstep easing
        const settle = THREE.MathUtils.smoothstep(t, 0.7, 1);
        const angle = Math.atan2(player.z - introCenter.z, player.x - introCenter.x) - (1 - ease) * Math.PI * 1.25;
        const radius = THREE.MathUtils.lerp(300, 200, ease);
        const flyPos = new THREE.Vector3(
            introCenter.x + Math.cos(angle) * radius,
            player.y + THREE.MathUtils.lerp(140, 30, ease),
            introCenter.z + Math.sin(angle) * radius
        );
        const flyLook = introCenter.clone().lerp(chaseLook, ease);
        camera.position.copy(flyPos).lerp(chasePos, settle);
        camera.lookAt(flyLook.lerp(chaseLook, settle));
    }
    sky.position.copy(camera.position);
    renderer.render(scene, camera);
}

animate();