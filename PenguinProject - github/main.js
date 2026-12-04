import * as THREE from 'three';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';

//Create new three.js scene, camera
const scene = new THREE.Scene();

const camera = new THREE.PerspectiveCamera(
    50, window.innerWidth / window.innerHeight, 0.1, 1000
);
camera.position.set(0, 9, 23);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(window.innerWidth, window.innerHeight);
document.body.appendChild(renderer.domElement);

//for music / audio
let musicLoaded = false;

const listener = new THREE.AudioListener();
camera.add(listener);

const music = new THREE.Audio(listener);


const audioLoader = new THREE.AudioLoader();
audioLoader.load('music/Snow-Cakes-with-friends.mp3', function( buffer ) {
    music.setBuffer(buffer);
    music.setLoop(true);
    music.setVolume(0.5);
})

//the direction a thing on the track faces, from the track's forward direction
function headingOf(dir) {
    return Math.atan2(-dir.x, -dir.z);
}

//scene environment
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

const snow = new THREE.Mesh(new THREE.PlaneGeometry(400, 400, 100, 100), snowMaterial);
snow.rotation.x = -Math.PI / 2;
snow.position.set(0, -0.13, -30);
scene.add(snow);

//Track: a random closed loop
const track_width = 16;

//Re-roll check: no sharp kinks, doesn't run into itself, and switches between left and right turns enough to be interesting
function trackIsGood(curve) {
    const n = 200;
    const gap = curve.getLength() / n;
    const pts = curve.getSpacedPoints(n);
    pts.pop();

    let side = 0, turned = 0, switches = 0;
    for (let i = 0; i < n; i++) {
        const a = pts[(i + 1) % n].clone().sub(pts[i]);
        const b = pts[(i + 2) % n].clone().sub(pts[(i + 1) % n]);
        const angle = Math.atan2(a.x * b.z - a.z * b.x, a.dot(b));   // signed turn at this point
        if (Math.abs(angle) * 11 > gap) return false;                  // tighter than radius 11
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

//Convex outline of a set of points (keeps only the outermost ones)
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

//Scatter random points, take their outline, then shove the middle of every edge in or out by a random
//amount. That's what makes the hairpins and chicanes. Re-rolled until trackIsGood passes.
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

        //push apart any points that ended up too close together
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

//Hills and dips: a few random waves that each repeat a whole number of times per lap.
//Every wave is (cos - 1), so the start line is always flat at height 0.
const waves = [];
for (let k = 0; k < 4; k++) {
    const freq = 1 + Math.floor(Math.random() * 6);   // bigger waves are the slow ones, small bumps the fast ones
    waves.push({ freq, amp: rng(10, 20) / freq * (Math.random() < 0.5 ? -1 : 1) });
}
let heightScale = 1;
function trackHeight(u) {
    let h = 0;
    for (const w of waves) h += w.amp * (Math.cos(2 * Math.PI * w.freq * u) - 1);
    return h * heightScale;
}

//flatten everything if the steepest part would be too steep to drive
let steepest = 0;
for (let i = 0; i < 400; i++) {
    steepest = Math.max(steepest, Math.abs(trackHeight((i + 1) / 400) - trackHeight(i / 400)) / (track_length / 400));
}
heightScale = Math.min(1, 0.35 / steepest);

//position + heading on the track: `dist` units from the start line, `lane` units right of centre
//(slope is the rise per unit forward: positive = uphill)
function trackFrame(dist, lane) {
    const u = THREE.MathUtils.clamp(dist / track_length, 0, 1);
    const center = track_curve.getPointAt(u);
    const dir = track_curve.getTangentAt(u);
    const slope = (trackHeight(u + 0.001) - trackHeight(u - 0.001)) / (0.002 * track_length);
    return { x: center.x - dir.z * lane, y: trackHeight(u), z: center.z + dir.x * lane, dir, slope };
}

function createTrack() {
    const segments = 400;
    const vertices = [];
    const indices = [];

    for (let i = 0; i < segments; i++) {
        const center = track_curve.getPointAt(i / segments);
        const dir = track_curve.getTangentAt(i / segments);

        //sideways direction (perpendicular to the way the track is heading)
        const sx = -dir.z * track_width / 2;
        const sz = dir.x * track_width / 2;

        //left and right edge of the track at this point
        const y = trackHeight(i / segments) - 0.10;
        vertices.push(center.x - sx, y, center.z - sz);
        vertices.push(center.x + sx, y, center.z + sz);

        //two triangles joining this slice to the next (the last one wraps back to the first)
        const a = i * 2;
        const b = ((i + 1) % segments) * 2;
        indices.push(a, a + 1, b, a + 1, b + 1, b);
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();

    scene.add(new THREE.Mesh(geometry, iceMaterial));
}

createTrack();

//Shape the flat snow into a mountainside: it sits just under the track near it, and falls away to a valley floor further out
function shapeSnow() {
    const n = 800;
    const spots = track_curve.getSpacedPoints(n);
    const heights = [];
    for (let i = 0; i < n; i++) heights.push(trackHeight(i / n));
    const valley = Math.min(...heights) - 12;

    //Drop the track points into a coarse grid so each snow vertex only has to look at its own cell and the
    //8 around it. The terrain only cares about track points within 58 units (past that it's pure valley floor),
    //and the cells are 60 wide, so nothing that matters can be missed.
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
        const wz = -pos.getY(v) + snow.position.z;

        //nearest point on the track (stays Infinity if nothing is within range, which means full valley)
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

        const away = THREE.MathUtils.smoothstep(Math.sqrt(best), track_width / 2 + 3, track_width / 2 + 50);
        pos.setZ(v, (1 - away) * (h - 1.0) + away * valley - snow.position.y);
    }
    pos.needsUpdate = true;
    snow.geometry.computeVertexNormals();
    return valley;
}
const valley = shapeSnow();

//Background: sky, sea with reflections, glacier walls, icebergs, ice floes and clouds.
//The valley floor is flooded a little, so the track sits on an icy ridge sticking out of the sea.
const waterY = valley + 6;
scene.fog = new THREE.Fog(0xb5d6ef, 350, 950);

//deterministic pseudo-random value from a position, so vertices that share a spot move together
function iceNoise(x, y, z) {
    const n = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453;
    return (n - Math.floor(n)) * 2 - 1;
}

//sky: a big dome that follows the camera, pale at the horizon and deeper blue overhead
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
sky.renderOrder = -1;
scene.add(sky);

//clouds: clusters of soft blobs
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

//sea: a mirror with a dark blue, glossy layer over it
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
        polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4
    })
);
seaTint.rotation.x = -Math.PI / 2;
seaTint.position.y = waterY + 0.1;
scene.add(seaTint);

//ice: faceted, white at the top and bluer toward the water
function makeGlacierWall(width, height, depth) {
    const geo = new THREE.BoxGeometry(width, height, depth, 36, 8, 4);
    const p = geo.attributes.position;
    const blue = new THREE.Color(0x5fb4ea), white = new THREE.Color(0xf2fbff);
    const colors = [];
    for (let v = 0; v < p.count; v++) {
        let x = p.getX(v), y = p.getY(v), z = p.getZ(v);
        if (y > height / 2 - 0.01) {
            //ragged top with the odd tower
            y += (iceNoise(x, 1, z) * 0.5 + 0.1) * height * 0.28;
            if (iceNoise(Math.round(x / 12), 5, 5) > 0.7) y += height * 0.35;
        }
        x += iceNoise(x, y, 2) * 3;                 // creases down the face
        z += iceNoise(x, y + 1, z) * 5;
        p.setXYZ(v, x, y, z);

        const t = THREE.MathUtils.clamp((y + height / 2) / height * 1.3, 0, 1);
        const streak = 1 + iceNoise(Math.round(x / 6), 0, 0) * 0.06;   // vertical streaks
        const c = blue.clone().lerp(white, t).multiplyScalar(streak);
        colors.push(c.r, c.g, c.b);
    }
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    const wall = new THREE.Mesh(geo, glacierMaterial);
    wall.userData.height = height;
    return wall;
}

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
        y = y > 0 ? y * stretch * r : y * 0.5;
        const pinch = y > 0.5 ? Math.max(0.35, 1 - (y - 0.5) * 0.6) : 1;   // narrower toward the top
        p.setXYZ(v, x * pinch * size, y * size, z * pinch * size);

        const c = deep.clone().lerp(top, THREE.MathUtils.clamp((y + 0.3) / 1.5, 0, 1));
        colors.push(c.r, c.g, c.b);
    }
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    return new THREE.Mesh(geo, glacierMaterial);
}

//one material shared by every wall and iceberg (the per-vertex colours are what make them differ)
//the emissive tint keeps the shadowed faces blue instead of grey
const glacierMaterial = new THREE.MeshPhongMaterial({ vertexColors: true, flatShading: true, shininess: 70, specular: 0x88aacc, emissive: 0x2a5a8a });

//somewhere in the open sea, well away from the track and its shoreline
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

//glacier walls looming around the horizon
for (let k = 0; k < 5; k++) {
    const a = (k + rng(-0.25, 0.25)) / 5 * Math.PI * 2;
    const r = rng(430, 520);
    const wall = makeGlacierWall(rng(220, 380), rng(70, 120), rng(50, 80));
    wall.position.set(Math.cos(a) * r, waterY + wall.userData.height / 2 - 10, Math.sin(a) * r);
    wall.rotation.y = Math.atan2(-Math.cos(a), -Math.sin(a));
    scene.add(wall);
}

//icebergs (farther ones are bigger so they still read from a distance)
for (let k = 0; k < 36; k++) {
    const spot = randomSeaSpot(90, 420);
    const berg = makeIceberg(rng(8, 20) + Math.hypot(spot.x, spot.z) * rng(0, 0.06), Math.random());
    berg.position.set(spot.x, waterY - 1, spot.z);
    berg.rotation.y = rng(0, Math.PI * 2);
    scene.add(berg);
}

//small flat ice floes bobbing on the water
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

//Obstacle / Present Adding
const obs_count = 14;
const obstacles = [];

//rng for placement of objects
function rng(min, max) {
    return Math.random() * (max - min) + min
}

const iceBlockGeometry = new THREE.BoxGeometry(1.5, 1.5, 1.5);
const iceBlockMaterial = new THREE.MeshPhongMaterial({ color: 0x60b9e8 });

function addIceBlock(x, y, z, dist, lane) {
    const block = new THREE.Mesh(iceBlockGeometry, iceBlockMaterial);
    block.position.set(x, y + 0.75, z);
    block.userData = { dist, lane, size: 1.5 };   // where it sits on the track (the AI penguins look at this) and how big it is
    scene.add(block);
    obstacles.push(block);
}

//Add the ice blocks at random spots along the track
for (let i = 0; i < obs_count; i++) {
    const dist = rng(40, track_length - 20);
    const lane = rng(-5.25, 5.25);
    const f = trackFrame(dist, lane);
    addIceBlock(f.x, f.y, f.z, dist, lane);
}

//Presents: grab them to go faster. They're scattered one at a time along the track, never on top of ice.
const presents = [];
const MAX_PRESENTS = 10;
const PRESENT_BOOST = 0.06;   // each present adds this much to a penguin's cruising speed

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

function nearIce(dist, lane) {
    return obstacles.some(b => Math.abs(b.userData.dist - dist) < 6 && Math.abs(b.userData.lane - lane) < 3);
}

//as many presents as ice blocks, each at its own random spot along the track just like the ice (one at a time, not in groups)
const PRESENT_COUNT = obs_count;
function nearPresent(dist, lane) {
    return presents.some(g => Math.abs(g.userData.dist - dist) < 6 && Math.abs(g.userData.lane - lane) < 3);
}

while (presents.length < PRESENT_COUNT) {
    const dist = rng(30, track_length - 50);
    const lane = rng(-4.5, 4.5);
    if (nearIce(dist, lane) || nearPresent(dist, lane)) continue;   // never on top of ice or another present
    const f = trackFrame(dist, lane);
    addPresent(f.x, f.y + 1.1, f.z, dist, lane);
}

//Mystery boxes: drive through one to get a random item (press E to use it). They sit in rows of three across the track,
//and come back a few seconds after being picked up.
const mysteryBoxes = [];
const respawning = [];   // picked-up boxes waiting to come back
const MYSTERY_ROWS = 3;
const MYSTERY_RESPAWN = 8;   // seconds

//a "?" painted on a canvas, wrapped around every box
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

//is there already ice, a present or another box close to this spot?
function isCrowded(dist, lane) {
    return [obstacles, presents, mysteryBoxes].some(list =>
        list.some(b => Math.abs(b.userData.dist - dist) < 6 && Math.abs(b.userData.lane - lane) < 3));
}

const MYSTERY_LANES = [-3.5, 0, 3.5];
//One row per equal stretch of the track, so they're spread right round the lap (never bunched up). Each row sits at a random spot
//inside the middle of its own stretch, which keeps at least MYSTERY_MIN_GAP between any two rows, even across the start line.
const MYSTERY_SPAN = track_length / MYSTERY_ROWS;
const MYSTERY_JITTER = 0.3;   // how far from the middle of its stretch a row may sit, as a fraction of the stretch
const MYSTERY_MIN_GAP = MYSTERY_SPAN * (1 - 2 * MYSTERY_JITTER);
for (let row = 0; row < MYSTERY_ROWS; row++) {
    let dist;
    do {
        dist = (row + 0.5 + rng(-MYSTERY_JITTER * 1000, MYSTERY_JITTER * 1000) / 1000) * MYSTERY_SPAN;
    } while (dist < 60 || dist > track_length - 60 || MYSTERY_LANES.some(lane => isCrowded(dist, lane)));   // keep off the start line and off other things
    for (const lane of MYSTERY_LANES) {
        const f = trackFrame(dist, lane);
        addMysteryBox(f.x, f.y + 1.3, f.z, dist, lane);
    }
}

//little shards that fly out when ice breaks or a present is picked up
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

//score readout
const pres = document.createElement('div');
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

const finish = new THREE.Mesh(
    new THREE.PlaneGeometry(track_width, 1),
    new THREE.MeshBasicMaterial({ color: 0xffd166, side: THREE.DoubleSide })
);
const finishFrame = trackFrame(track_length, 0);
finish.rotation.set(-Math.PI / 2, 0, headingOf(finishFrame.dir));
finish.position.set(finishFrame.x, finishFrame.y - 0.07, finishFrame.z);
scene.add(finish);


 // Christmas trees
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


   // Colored Christmas bulbs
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

// Place trees on the snow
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
            // Only 2 trees have actual point lights
            const withLight = (i === 0 && side === -1) ||
                              (i === 8 && side === 1);

            const tree = createTree(withLight, side === -1? 0 : 2);
            tree.position.copy(hits[0].point);
        }
    }
}

//presents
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
    gift.userData.groundY = size/2;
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
giftPile.position.set(finishFrame.x, finishFrame.y, finishFrame.z);   // the gift pile sits on the finish line
giftPile.rotation.y = headingOf(finishFrame.dir);
scene.add(giftPile);
giftPile.visible = false;
giftPile.userData = {dist: track_length, lane: 0,size: 9};
let giftPileHit = false;


const christmasLight = new THREE.PointLight(0xffdd88, 50, 30);

christmasLight.position.set(finishFrame.x, finishFrame.y + 7, finishFrame.z);

scene.add(christmasLight);
christmasLight.visible = false;

//penguins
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
        wing.geometry.translate(0, -1, 0);   // pivot at the shoulder so the flipper swings from the top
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

//The field: the player (index 0) plus 4 computer penguins. The player's speed is fixed; each computer penguin rolls its own random
//speed, always faster than the player's.
const AI_COUNT = 4;
const PLAYER_SPEED = 18;
const PLAYER_BOOST = 13;   // extra speed while the up arrow is held (the computer penguins only get their catch-up burst when they fall far behind)
const AI_FASTER = [1, 3];     // each computer penguin's base speed is the player's plus a random amount in this range (min, max)
const penguinColors = [0x181818, 0x314a8a, 0x6a3c75, 0x8a3a31, 0x2f6b4f];

//Start grid: three across at the front (the player in the middle), the rest staggered behind. One slot per penguin: [lane, row].
//Each penguin needs 2.5 of lane, and rows are a penguin's length plus a little apart.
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
    if (i > 0) {
        penguin.ai = true;
        penguin.skill = 0.9 - (i - 1) * 0.05;   // how often it manages to roll through ice: 0.9 for the first computer penguin down to 0.75
        penguin.seen = new Set();       // ice blocks it has already decided about
        penguin.noticed = new Map();    // bombs and snowballs it has already reacted to (and whether it spotted them)
    }
    penguins.push(penguin);
}

//Every penguin also gets a bubble (bubble shield item) and a block of ice (frozen by an ice bomb). They're separate meshes that
//follow the penguin rather than children of it, so they never change the penguin's collision box.
const shieldGeometry = new THREE.SphereGeometry(1, 20, 14);
const shieldMaterial = new THREE.MeshPhongMaterial({
    color: 0x9fe8ff, transparent: true, opacity: 0.3, shininess: 100, specular: 0xffffff, depthWrite: false
});
const frozenGeometry = new THREE.BoxGeometry(2.3, 1.9, 3.4);
const frozenMaterial = new THREE.MeshPhongMaterial({
    color: 0xaee6ff, transparent: true, opacity: 0.55, shininess: 90, specular: 0xffffff, depthWrite: false
});
for (const p of penguins) {
    p.lastDist = p.dist;   // where it was at the end of the last frame (stopAtPenguins needs to know which way it came from)
    p.lastLane = p.lane;
    p.mesh.userData.owner = p;   // a ray that hits any part of the penguin can find out whose it is
    p.targets = penguins.filter(q => q !== p).map(q => q.mesh);   // everything a snowball thrown by p can hit
    p.shieldMesh = new THREE.Mesh(shieldGeometry, shieldMaterial);
    p.shieldMesh.scale.set(1.3, 1.2, 2.0);
    p.iceMesh = new THREE.Mesh(frozenGeometry, frozenMaterial);
    for (const effect of [p.shieldMesh, p.iceMesh]) {
        effect.rotation.order = 'YXZ';   // same order the penguin itself turns in: heading first, then the slope tilt
        effect.visible = false;
        scene.add(effect);
    }
}

const player = penguins[0];
//victory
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
scene.add(camera);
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

//place readout (bottom left) and minimap (bottom right)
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

//the track outline is the same all race, so draw it once; the map is scaled to fit the whole track
const mapPoints = [];
for (let i = 0; i < 200; i++) mapPoints.push(track_curve.getPointAt(i / 200));
const mapMin = { x: Infinity, z: Infinity };
const mapMax = { x: -Infinity, z: -Infinity };
for (const q of mapPoints) {
    mapMin.x = Math.min(mapMin.x, q.x); mapMax.x = Math.max(mapMax.x, q.x);
    mapMin.z = Math.min(mapMin.z, q.z); mapMax.z = Math.max(mapMax.z, q.z);
}
const mapScale = (MAP_SIZE - 2 * MAP_PAD) / Math.max(mapMax.x - mapMin.x, mapMax.z - mapMin.z);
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
    const f = trackFrame(0, 0);   // start line
    c.fillStyle = '#ffd166';
    c.fillRect(mapX(f.x) - 3, mapY(f.z) - 3, 6, 6);
}

function drawMiniMap() {
    mapCtx.clearRect(0, 0, MAP_SIZE, MAP_SIZE);
    mapCtx.drawImage(mapTrack, 0, 0);
    for (let k = penguins.length - 1; k >= 0; k--) {   // player last, so it's drawn on top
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

//variables for points
const ICE_POINTS = 15;
const ICE_PENALTY = 10;
const PRES_POINTS = 5;
const SNOW_POINTS = 25;
const SNOW_PENALTY = 10;

//1st, 2nd, 3rd... by how far round the race each penguin is; penguins that have finished stay in the order they finished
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
const keys = { left: false, right: false, up: false };
const clock = new THREE.Clock();

//Fly-over before the race: the camera circles the island while the penguins wait, then settles in behind them
const INTRO_TIME = 10;   // seconds (Enter skips it)
let introTime = 0;
const introCenter = new THREE.Vector3();
for (const s of shoreSpots) introCenter.add(s);
introCenter.divideScalar(shoreSpots.length);

function onKeyDown(event) {
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp'].includes(event.key)) {
        event.preventDefault();
    }
    if (event.key === 'ArrowLeft' || event.key.toLowerCase() === 'a') keys.left = true;
    if (event.key === 'ArrowRight' || event.key.toLowerCase() === 'd') keys.right = true;
    if (event.key === 'ArrowUp' || event.key.toLowerCase() === 'w') keys.up = true;

    if (event.key === 'Enter') {
        introTime = INTRO_TIME;
        music.play();
    }// skip the fly-over

    if (event.key.toLowerCase() === 'e' && introTime >= INTRO_TIME) useItem(player);

    if (event.code === 'Space') {
        event.preventDefault();   // stops the page from scrolling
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


// puts the penguin at its distance/lane along the track
function placeOnTrack(p) {
    const f = trackFrame(p.dist, p.lane);
    p.x = f.x; p.y = f.y; p.z = f.z; p.dir = f.dir; p.slope = f.slope;
}

// places the penguin's mesh at (x, y, z), facing along the track, tilted with the slope, plus its hit spin and front roll, lying down
const _step = new THREE.Matrix4();   // scratch matrix reused for every step below (no per-frame allocation)
function updatePenguinMatrix(p) {
    const hop = Math.sin(p.roll / 2);   // a little lift mid-roll so the tumbling body clears the ground
    p.mesh.matrix.makeTranslation(p.x, p.y + hop, p.z)
        .multiply(_step.makeRotationY(headingOf(p.dir)))
        .multiply(_step.makeRotationX(Math.atan(p.slope)))
        .multiply(_step.makeRotationY(p.spin))
        .multiply(_step.makeTranslation(0, 0.7, 0))                   // front roll: tumble forward around the middle of the body
        .multiply(_step.makeRotationX(-p.roll))
        .multiply(_step.makeTranslation(0, 0, 1.25))                  // undo the roll pivot (-0.7), lift onto the track (+0.7) and centre the body (1.25)
        .multiply(_step.makeRotationX(-Math.PI / 2));                 // lay the penguin down, head first
    p.mesh.matrixWorldNeedsUpdate = true;   // so collision boxes see the new position right away
}

//update the penguin's points
function updatePoints(p, pointNum, deduct) {
    if (deduct === true) {
        if (p.points < pointNum) { p.points = 0; }
        else { p.points -= pointNum; }
    }
    else { p.points += pointNum; }
}

// overlap test for things lying on the track (ice, presents, mystery boxes): returns the first one in the list that touches the penguin,
// or null. Done in track terms, like the penguin-vs-penguin walls: a thing is touched when it's within the penguin's footprint plus
// half its own size, along and across the track. (Not with world-axis bounding boxes, which grow whenever the track runs diagonally,
// so the penguin's hitbox would depend on which way the track happens to be facing.)
function findCollision(p, things) {
    for (const thing of things) {
        const { dist, lane, size } = thing.userData;
        if (Math.abs(alongGap(dist, p.dist)) < (PENGUIN_LENGTH + size) / 2 && Math.abs(lane - p.lane) < (PENGUIN_WIDTH + size) / 2) return thing;
    }
    return null;
}

// Space: tumble forward. Smashes through any ice on the way (see hitIce).
function startRoll(p) {
    if (p.rolling || p.spinning || p.rollCooldown > 0 || p.frozen > 0) return;
    p.rolling = true;
    p.roll = 0;
}

// what getting smacked does: mid-roll (or already spinning, or frozen) nothing happens; otherwise the penguin spins out,
// drops a present and loses its speed. Ice blocks and snowballs both end up here.
function spinOut(p) {
    if (p.rolling || p.spinning || p.frozen > 0) return;
    p.spinning = true;
    p.spin = 0;
    p.presents = Math.max(0, p.presents - 1);
    p.vel = 4.5;
}

// the ice always shatters, whatever it hits
function hitIce(p, block) {
    scene.remove(block);
    obstacles.splice(obstacles.indexOf(block), 1);
    spawnBurst(block.position, iceShardMaterial, 12);
    
    if (p.rolling === true) { updatePoints(p, ICE_POINTS, false); }
    else { updatePoints(p, ICE_PENALTY, true); }
    
    spinOut(p);
}

// presents are collected on contact and the penguin carries straight on
function collectPresent(p, gift) {
    scene.remove(gift);
    presents.splice(presents.indexOf(gift), 1);
    spawnBurst(gift.position, giftShardMaterial, 8);
    p.presents = Math.min(MAX_PRESENTS, p.presents + 1);
    updatePoints(p, PRES_POINTS, false);
}

//Penguins are solid walls to each other. Each one takes up a rectangle on the track (PENGUIN_LENGTH along it, PENGUIN_WIDTH across,
//measured between centres). When a penguin moves, it is stopped dead against anything it ran into. The penguin it ran into is
//never touched, so nobody is ever pushed, nudged or dragged by anybody else, and nobody can pass through.
//Sized from the model itself: it is 2.43 long, and 1.75 wide with the flippers tucked in but 2.5 wide with them fully out
//(they flap constantly), so the width has to cover the flippers or side-by-side penguins clip into each other.
const PENGUIN_LENGTH = 2.6;
const PENGUIN_WIDTH = 2.5;
const TOUCH = 0.0001;   // an overlap smaller than this is just two penguins touching

//how far a is ahead of b along the track (negative if behind). The track is a loop, so this takes the short way round
function alongGap(a, b) {
    const gap = a - b;
    if (gap > track_length / 2) return gap - track_length;
    if (gap < -track_length / 2) return gap + track_length;
    return gap;
}

function overlapping(along, side) {
    return Math.abs(along) < PENGUIN_LENGTH - TOUCH && Math.abs(side) < PENGUIN_WIDTH - TOUCH;
}

// p has just moved from (prevDist, prevLane) to where p.dist and p.lane are now. Pull it back out of any penguin it has run into.
function stopAtPenguins(p, prevDist, prevLane) {
    if (p.dist >= track_length) return;   // penguins that have crossed the finish line are out of the way

    for (let pass = 0; pass < 2; pass++) {   // twice, in case stopping against one penguin pressed it into another
        for (const q of penguins) {
            if (q === p || q.dist >= track_length) continue;
            const along = alongGap(p.dist, q.dist);
            const side = p.lane - q.lane;
            if (!overlapping(along, side)) continue;

            //which way did it run into the wall? Whichever direction it was clear in before this move (so a penguin pressed
            //against a wall beside it still slides forward, and one pressed against a wall ahead can still steer away)
            const prevAlong = alongGap(prevDist, q.dist);
            const prevSide = prevLane - q.lane;
            const alongWasClear = Math.abs(prevAlong) >= PENGUIN_LENGTH - TOUCH;
            const sideWasClear = Math.abs(prevSide) >= PENGUIN_WIDTH - TOUCH;
            let stopAlong;
            if (alongWasClear !== sideWasClear) stopAlong = alongWasClear;
            else stopAlong = PENGUIN_LENGTH - Math.abs(along) < PENGUIN_WIDTH - Math.abs(side);   // came in at a corner: stop on the shallower side

            if (!stopAlong) {
                const laneBefore = p.lane;
                const sideDir = (sideWasClear ? prevSide : side) >= 0 ? 1 : -1;   // which side of the wall it's on
                p.lane = THREE.MathUtils.clamp(q.lane + sideDir * PENGUIN_WIDTH, -5, 5);
                if (!overlapping(along, p.lane - q.lane)) continue;
                p.lane = laneBefore;   // wedged between the wall and the edge of the track, so stop it along the track instead
            }

            const alongDir = (alongWasClear ? prevAlong : along) >= 0 ? 1 : -1;   // ahead of the wall or behind it
            let stopped = q.dist + alongDir * PENGUIN_LENGTH;
            if (stopped < 0) stopped += track_length;
            else if (stopped > track_length) stopped = track_length;
            p.dist = stopped;
            if (alongDir < 0) p.vel = Math.min(p.vel, q.vel);   // ran into the back of it: can't be going faster than it is
        }
    }
}

//Computer penguin tuning. Only the player has the up-arrow boost; a computer penguin that falls far behind gets a catch-up burst instead.
//AI_DIFFICULTY scales that burst: 0 = relaxed, 1 = normal, 2 = ruthless.
const AI_DIFFICULTY = 1;
const RUBBER_RANGE = 120;      // race progress over which the AI's speed ceiling tightens while it's ahead of the player
const CATCHUP_START = 15;      // a computer penguin this far behind the player (or less) just races normally...
const CATCHUP_FULL = 80;       // ...and one this far behind (or more) gives chase at full catch-up speed until it draws level with the player
const CATCHUP_PATIENCE = 8;    // seconds a computer penguin will sit behind the player before it zooms past, however close it is
const RUBBER_CATCHUP = 22;     // extra speed for a computer penguin that's fallen far behind the player: a bit more than PLAYER_BOOST, so it closes in and can pass
const RUBBER_LEAD_NEAR = 8;    // how much faster than the player's cruising speed an AI right in front of the player may go
const RUBBER_LEAD_FAR = 3;     // ...and one RUBBER_RANGE or more ahead (the player's up arrow adds PLAYER_BOOST, so they close in fast)
const AI_LOOKAHEAD = 12;       // plus 0.9 * its speed: how far ahead it watches for ice and bombs
const AI_ICE_CLEARANCE = 2.2;  // lane gap that keeps a penguin (flippers out) clear of an ice block
const AI_BOMB_CLEARANCE = 4;   // lane gap that keeps it out of a bomb's trigger range
const AI_DODGE_RATE = 12;      // sideways speed when dodging (the same as the player's steering)

//how far along the whole race a penguin is, laps included
function raceProgress(p) {
    return (p.laps - 1) * track_length + p.dist;
}

//extra cruising speed for a computer penguin: its version of holding the up arrow, plus rubber-banding against the player
//(a long way behind the player it speeds up, a long way ahead it eases off, so the race stays close)
function aiBoost(p, dt = 0) {
    if (player.laps >= TOTAL_LAPS && player.dist >= track_length) return 0;   // the player has finished: no more catching up needed
    const behind = raceProgress(player) - raceProgress(p);                   // positive when p is behind the player
    if (behind <= 0) { p.chasing = false; p.behindTime = 0; }                // it's drawn level or passed: back to normal racing
    else {
        p.behindTime = (p.behindTime || 0) + dt;                             // how long it has been stuck behind the player
        if (behind >= CATCHUP_FULL || p.behindTime >= CATCHUP_PATIENCE) p.chasing = true;   // too far back, or too long behind: gives chase until it's past
    }
    if (p.chasing) return RUBBER_CATCHUP * AI_DIFFICULTY;                    // the full burst, which is faster than the player's boost, so it passes
    const pull = THREE.MathUtils.clamp((behind - CATCHUP_START) / (CATCHUP_FULL - CATCHUP_START), 0, 1);
    return pull * RUBBER_CATCHUP * AI_DIFFICULTY;                            // a smaller burst while only a little way back
}

// How fast a computer penguin may go while it's ahead of the player, so the player's up-arrow boost always lets them run it down.
// Counted from the player's own cruising speed (presents included), so the AI's presents/base speed can't outrun the boost: close to
// the player it can be quite a bit faster (the race stays tight), a long way ahead it can only be a little faster, which the boost beats easily.
function aiSpeedCeiling(p) {
    if (player.laps >= TOTAL_LAPS && player.dist >= track_length) return Infinity;   // the player has finished
    const lead = raceProgress(p) - raceProgress(player);
    if (lead <= 0) return Infinity;
    const pull = Math.min(1, lead / RUBBER_RANGE);
    return player.speed * (1 + PRESENT_BOOST * player.presents) + RUBBER_LEAD_NEAR + (RUBBER_LEAD_FAR - RUBBER_LEAD_NEAR) * pull;
}

//the lane of the best pickup just ahead: an empty-handed penguin goes for a mystery box (worth more than a present), otherwise
//a present. Anything with ice next to it is skipped, so it never drives into ice for a present.
function bestPickup(p, list, range) {
    let best = null, bestScore = Infinity;
    for (const thing of list) {
        const ahead = alongGap(thing.userData.dist, p.dist);
        if (ahead <= 0 || ahead > range || nearIce(thing.userData.dist, thing.userData.lane)) continue;
        const score = ahead + 5 * Math.abs(thing.userData.lane - p.lane);   // closer and better lined up is better
        if (score < bestScore) { best = thing; bestScore = score; }
    }
    return best ? best.userData.lane : null;
}

function aiPickupLane(p) {
    if (p.item === 'snowball') {   // holding a snowball: line up behind someone to shoot at
        const ahead = nearestAhead(p);
        if (ahead && alongGap(ahead.dist, p.dist) < 60) return ahead.lane;
    }
    if (!p.item) {
        const lane = bestPickup(p, mysteryBoxes, 70);
        if (lane !== null) return lane;
    }
    return bestPickup(p, presents, 45);
}

//slide sideways, away from something sitting at `lane`, if p is closer to it than `clearance`
function dodgeAround(p, lane, clearance, dt) {
    const offset = p.lane - lane;
    if (Math.abs(offset) >= clearance) return;
    let away = offset === 0 ? (lane <= 0 ? 1 : -1) : Math.sign(offset);   // keep going the way it's already offset (dead on: toward the middle)
    if (Math.abs(lane + away * clearance) > 5) away = -away;              // no room on that side, so go round the other one
    p.lane += away * AI_DODGE_RATE * dt;
}

//is a snowball thrown by someone else on its way to p? `reach` is how far behind p it has to be before it counts
function snowballIncoming(p, s, reach) {
    const behind = alongGap(p.dist, s.dist);   // positive when the snowball is behind p
    const aimedAtP = s.target ? s.target === p : Math.abs(s.lane - p.lane) < 1.6;
    return s.owner !== p && aimedAtP && behind > 0 && behind < reach;
}

//the computer penguins: grab pickups, steer around ice and bombs, roll through whatever they can't avoid, and use their items
function aiDrive(p, dt) {
    const lane = aiPickupLane(p);
    if (lane !== null) p.lane += THREE.MathUtils.clamp(lane - p.lane, -6 * dt, 6 * dt);

    //penguins are solid, so steer around one that's right ahead (toward the roomier side of the track) instead of queueing behind it
    for (const q of penguins) {
        const ahead = alongGap(q.dist, p.dist);
        if (q !== p && q.dist < track_length && ahead > 0 && ahead < 10 && Math.abs(q.lane - p.lane) < PENGUIN_WIDTH) {
            //keep moving the way it's already offset from the penguin ahead, so it doesn't flip back and forth (dead ahead: toward the middle)
            const away = p.lane === q.lane ? (q.lane <= 0 ? 1 : -1) : Math.sign(p.lane - q.lane);
            p.lane += away * 8 * dt;
        }
    }

    //steer round ice and other penguins' bombs (it doesn't always spot a bomb), which wins over chasing pickups
    const look = AI_LOOKAHEAD + p.vel * 0.9;
    for (const block of obstacles) {
        const ahead = alongGap(block.userData.dist, p.dist);
        if (ahead > 0 && ahead < look) dodgeAround(p, block.userData.lane, AI_ICE_CLEARANCE, dt);
    }
    for (const bomb of bombs) {
        const s = bomb.userData;
        const ahead = alongGap(s.dist, p.dist);
        if (s.owner === p || s.flight < BOMB_FLIGHT || ahead <= 0 || ahead > look) continue;   // only landed bombs, and not its own
        if (!p.noticed.has(bomb)) p.noticed.set(bomb, Math.random() < p.skill);
        if (p.noticed.get(bomb)) dodgeAround(p, s.lane, AI_BOMB_CLEARANCE, dt);
    }

    //what it couldn't steer clear of, it rolls through: ice about to hit it, or a snowball about to hit it (usually succeeds)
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

    //use whatever item it's holding once its reaction delay is up and the moment is right
    if (p.item) {
        p.itemAge += dt;
        p.itemDelay -= dt;
        if (p.itemDelay <= 0 && aiWantsItem(p)) useItem(p);
    }
}

//Items. A mystery box gives a penguin one random item. The player uses theirs with E, the computer penguins use theirs when it suits them.
const ITEM_TYPES = ['snowball', 'snowball', 'rainbow', 'fish', 'bomb', 'shield'];   // plain snowballs come up twice as often
const ITEM_LABELS = { snowball: '⚪ Snowball', rainbow: '🌈 Rainbow snowball', fish: '🐟 Fish', bomb: '🧊 Ice bomb', shield: '🫧 Bubble shield' };

const FISH_TIME = 3;           // seconds of speed boost
const FISH_BOOST = 14;         // added to cruising speed while it lasts (a present adds about 1)
const SHIELD_TIME = 8;         // seconds, or until it soaks up one hit
const FREEZE_TIME = 3;         // seconds
const SNOWBALL_SPEED = 55;     // units per second along the track
const RAINBOW_SPEED = 45;      // a rainbow snowball with nobody to chase (otherwise see RAINBOW_CATCHUP)
const RAINBOW_CATCHUP = 40;    // a rainbow snowball always travels this much faster than the penguin it's chasing, so it can always catch it
const RAINBOW_CATCH_RADIUS = 1.6;   // a rainbow snowball this close to its target counts as a hit (even if it ended up inside it)
const RAINBOW_STEER = 25;      // how fast it slides sideways toward the penguin it's chasing
const SNOWBALL_HEIGHT = 1.0;   // about the middle of a penguin lying down
const BOMB_FLIGHT = 0.8;       // seconds in the air
const BOMB_SPEED = 32;         // units per second along the track while flying
const BOMB_ARC = 5;            // height of the lob
const BOMB_FUSE = 4;           // seconds on the ground before it goes off by itself
const BOMB_TRIGGER = 3.5;      // a penguin this close sets it off early
const BOMB_RADIUS = 12;        // everything this close to the blast is frozen
const BLAST_TIME = 0.4;        // how long the blast flash takes to grow and fade

const burstAt = new THREE.Vector3();   // scratch point for shard bursts around a penguin

//the nearest penguin in front of p on the track (the short way round the loop) that hasn't finished yet; null if nobody is
function nearestAhead(p) {
    let nearest = null, nearestGap = Infinity;
    for (const q of penguins) {
        const gap = alongGap(q.dist, p.dist);   // positive when q is in front of p
        if (q !== p && q.dist < track_length && gap > 0 && gap < nearestGap) {
            nearest = q;
            nearestGap = gap;
        }
    }
    return nearest;
}

//would a penguin close behind p, in about the same lane, run into a bomb dropped here?
function mineWouldHit(p) {
    return penguins.some(q => q !== p && q.dist < track_length && alongGap(p.dist, q.dist) > 0 && alongGap(p.dist, q.dist) < 50 && Math.abs(q.lane - p.lane) < 3);
}

//is something about to hit p that a shield would stop? (a snowball on its way, or a bomb it's almost on top of)
function aiThreatened(p) {
    if (snowballs.some(ball => snowballIncoming(p, ball.userData, 40))) return true;
    return bombs.some(bomb => {
        const s = bomb.userData, ahead = alongGap(s.dist, p.dist);
        return s.owner !== p && s.flight >= BOMB_FLIGHT && ahead > 0 && ahead < 14 && Math.abs(s.lane - p.lane) < AI_BOMB_CLEARANCE;
    });
}

//the computer penguins choose their moment: attacks when there's a good shot, a shield when something is coming
function aiWantsItem(p) {
    if (p.itemAge > 10) return true;   // never sit on an item for ever (boxes can't be picked up while holding one)
    const ahead = nearestAhead(p);
    const gap = ahead ? alongGap(ahead.dist, p.dist) : Infinity;
    if (p.item === 'snowball') return gap < 60 && Math.abs(ahead.lane - p.lane) < 1.5;   // only worth firing down a straight line
    if (p.item === 'rainbow') return gap < 120;                                           // heat-seeking, so any target will do
    if (p.item === 'bomb') return mineWouldHit(p);                                        // it lands ahead and trips whoever follows
    if (p.item === 'shield') return aiThreatened(p);
    return true;   // fish: always worth using
}

// mystery boxes are collected on contact (only by a penguin with empty hands) and come back after a while
function collectMysteryBox(p, box) {
    scene.remove(box);
    mysteryBoxes.splice(mysteryBoxes.indexOf(box), 1);
    box.userData.respawn = MYSTERY_RESPAWN;
    respawning.push(box);
    spawnBurst(box.position, mysteryShardMaterial, 10);
    p.item = ITEM_TYPES[Math.floor(Math.random() * ITEM_TYPES.length)];
    p.itemDelay = rng(1, 3);   // the computer penguins take a moment to react
    p.itemAge = 0;
}

// E: use the item you're holding
function useItem(p) {
    if (!p.item || p.frozen > 0 || p.dist >= track_length) return;
    const item = p.item;
    p.item = null;

    if (item === 'fish') {
        p.boost = FISH_TIME;
        p.vel += 8;   // an instant kick, then the higher cruising speed carries it on
        spawnBurst(burstAt.set(p.x, p.y + 1, p.z), fishShardMaterial, 10);
    }
    if (item === 'shield') p.shield = SHIELD_TIME;
    if (item === 'snowball') launchSnowball(p, false);
    if (item === 'rainbow') launchSnowball(p, true);
    if (item === 'bomb') throwBomb(p);
}

//a bubble shield soaks up one hit and pops
function popShield(p) {
    p.shield = 0;
    spawnBurst(burstAt.set(p.x, p.y + 1, p.z), iceShardMaterial, 14);
}

function freeze(p) {
    p.frozen = FREEZE_TIME;
    p.spinning = false; p.spin = 0;   // whatever it was doing stops dead
    p.rolling = false; p.roll = 0;
    p.vel = 0;
}

//distance from a point to the middle of a penguin
function distanceToPenguin(point, p) {
    return Math.hypot(p.x - point.x, p.y + 0.7 - point.y, p.z - point.z);
}

//Snowballs. A regular one flies straight down its lane. A rainbow one is heat-seeking: it locks on to the nearest penguin in front of
//the thrower at the moment it's thrown and chases it, closing the distance along the track and sliding into its lane, always
//faster than its target (and it turns back if it overshoots). Each frame the snowball fires a ray from where it was to where it's going, and the first
//thing that ray hits is what the snowball hits.
const snowballs = [];
const snowballGeometry = new THREE.SphereGeometry(0.45, 12, 8);
const snowballMaterial = new THREE.MeshPhongMaterial({ color: 0xffffff, emissive: 0x7a9ab8 });
const snowRaycaster = new THREE.Raycaster();
const rayStep = new THREE.Vector3();
const nextSpot = new THREE.Vector3();

function launchSnowball(p, rainbow) {
    //rainbow ones get their own material so each can cycle through colours on its own
    const ball = new THREE.Mesh(snowballGeometry, rainbow ? new THREE.MeshPhongMaterial({ emissive: 0x333333 }) : snowballMaterial);
    const f = trackFrame(p.dist, p.lane);
    ball.position.set(f.x, f.y + SNOWBALL_HEIGHT, f.z);   // starts on the thrower and flies off ahead of it
    const target = rainbow ? nearestAhead(p) : null;   // a rainbow snowball locks on once, here, to the nearest penguin in front
    //it lives long enough to run down a target on the far side of the track; with nothing to chase it just flies off and fizzles
    ball.userData = { owner: p, dist: p.dist, lane: p.lane, rainbow, target, life: target ? 10 : rainbow ? 5 : 3 };
    scene.add(ball);
    snowballs.push(ball);
}

function removeSnowball(k) {
    const ball = snowballs[k];
    scene.remove(ball);
    if (ball.userData.rainbow) ball.material.dispose();
    snowballs.splice(k, 1);
}

// a snowball does exactly what an ice block does (see spinOut), unless a bubble shield takes the hit instead
function snowballHit(p) {
    if (p.shield > 0) popShield(p);
    else {
        updatePoints(p, SNOW_PENALTY, true);
        spinOut(p);
    };
}

function updateSnowballs(dt) {
    for (const p of penguins) p.mesh.updateMatrixWorld(true);   // rays read world matrices, which are normally only refreshed at render time

    for (let k = snowballs.length - 1; k >= 0; k--) {
        const ball = snowballs[k], s = ball.userData;

        if (s.target) {
            //heat-seeking: head for wherever the target is right now, never moving further than the gap (so it can't overshoot,
            //and if it somehow ends up past the target it turns around)
            const speed = Math.max(RAINBOW_SPEED, s.target.vel + RAINBOW_CATCHUP);
            const closing = THREE.MathUtils.clamp(alongGap(s.target.dist, s.dist), -speed * dt, speed * dt);
            s.dist += closing;
            const slide = THREE.MathUtils.clamp(s.target.lane - s.lane, -RAINBOW_STEER * dt, RAINBOW_STEER * dt);
            s.lane = THREE.MathUtils.clamp(s.lane + slide, -5, 5);
        } else {
            s.dist += (s.rainbow ? RAINBOW_SPEED : SNOWBALL_SPEED) * dt;
        }
        if (s.dist >= track_length) s.dist -= track_length;   // the track is a loop
        else if (s.dist < 0) s.dist += track_length;
        const f = trackFrame(s.dist, s.lane);
        nextSpot.set(f.x, f.y + SNOWBALL_HEIGHT, f.z);

        //the ray: from where the snowball is now to where it's about to be. A ray (not a point check) so a fast snowball
        //can't jump straight over a penguin between two frames.
        rayStep.subVectors(nextSpot, ball.position);
        const reach = rayStep.length();
        if (reach === 0) continue;
        snowRaycaster.set(ball.position, rayStep.divideScalar(reach));
        snowRaycaster.far = reach;
        const penguinHit = snowRaycaster.intersectObjects(s.owner.targets, true)[0];   // anyone but the thrower
        const iceHit = snowRaycaster.intersectObjects(obstacles)[0];
        const penguinReach = penguinHit ? penguinHit.distance : Infinity;
        const iceReach = iceHit ? iceHit.distance : Infinity;

        if (penguinReach < Infinity || iceReach < Infinity) {
            
            
            if (penguinReach <= iceReach) {
                let part = penguinHit.object;
                while (!part.userData.owner) part = part.parent;   // up from the body part that was hit to the whole penguin
                if (part.userData.owner.shield === 0) { updatePoints(s.owner, SNOW_POINTS, false); }
                snowballHit(part.userData.owner);
                spawnBurst(penguinHit.point, snowShardMaterial, 10);
                
            } else {
                spawnBurst(iceHit.point, snowShardMaterial, 6);   // splats against the ice, which stays where it is
            }
            removeSnowball(k);
            continue;
        }

        //a heat-seeker that has caught its target hits it even if the ray never crossed the body (for example the target
        //was mid-roll and has landed around the snowball, so the ray starts inside it)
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

//Ice bombs: lobbed forward, then they sit on the track until a penguin (other than the thrower) comes close or the fuse runs out.
//The blast freezes everything near it except the thrower.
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

function explodeBomb(k) {
    const bomb = bombs[k];
    for (const q of penguins) {
        if (q === bomb.userData.owner || distanceToPenguin(bomb.position, q) > BOMB_RADIUS) continue;
        if (q.shield > 0) popShield(q);
        else freeze(q);
    }
    spawnBurst(bomb.position, iceShardMaterial, 30);

    //an expanding see-through sphere shows how far the blast reached (its own material, since each one fades separately)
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
        const t = s.flight / BOMB_FLIGHT;   // 0 at the throw, 1 on landing
        bomb.position.set(f.x, f.y + 0.7 + 4 * BOMB_ARC * t * (1 - t), f.z);
        bomb.rotation.y += 3 * dt;
        if (flying) continue;

        s.fuse -= dt;
        bomb.scale.setScalar(1 + 0.15 * Math.sin(clock.elapsedTime * 14));   // twitches while it waits
        let trip = s.fuse <= 0;
        for (const q of penguins) {
            if (q !== s.owner && distanceToPenguin(bomb.position, q) < BOMB_TRIGGER) trip = true;
        }
        if (trip) explodeBomb(k);
    }
}

function updateBlasts(dt) {
    for (let k = blasts.length - 1; k >= 0; k--) {
        const blast = blasts[k];
        blast.userData.life -= dt;
        const left = Math.max(0, blast.userData.life / BLAST_TIME);   // 1 when it starts, 0 when it's gone
        blast.scale.setScalar(BOMB_RADIUS * (1 - left) + 0.01);
        blast.material.opacity = 0.5 * left;
        if (blast.userData.life <= 0) {
            scene.remove(blast);
            blast.material.dispose();
            blasts.splice(k, 1);
        }
    }
}

//the bubble and the block of ice follow their penguin around, lined up with its body
function placeAround(effect, p) {
    effect.position.set(p.x, p.y + 0.8, p.z);
    effect.rotation.set(Math.atan(p.slope), headingOf(p.dir), 0);
}

function updatePenguinEffects(p) {
    const blink = Math.floor(clock.elapsedTime * 8) % 2 === 0;   // the bubble flickers when it's about to run out
    p.shieldMesh.visible = p.shield > 1.5 || (p.shield > 0 && blink);
    p.iceMesh.visible = p.frozen > 0;
    if (p.shieldMesh.visible) placeAround(p.shieldMesh, p);
    if (p.iceMesh.visible) placeAround(p.iceMesh, p);
}

const TOTAL_LAPS = 2;
let giftDelay = 5;
const chasePos = new THREE.Vector3();    // camera targets, refilled every frame instead of re-allocated
const chaseLook = new THREE.Vector3();

function animate() {
    requestAnimationFrame(animate);
    const dt = Math.min(clock.getDelta(), 0.05);
    if (introTime < INTRO_TIME) introTime += dt;
    const racing = introTime >= INTRO_TIME;

    const canSteer = racing && player.frozen <= 0;
    if (canSteer && keys.left) player.lane -= 12 * dt;
    if (canSteer && keys.right) player.lane += 12 * dt;

    for (let i = 0; i < penguins.length; i++) {
        const p = penguins[i];

        //hit spin (after smacking ice) and front roll (Space), each on its own timer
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
                p.rollCooldown = 0.8;   // can't chain rolls back to back
            }
        }
        p.rollCooldown = Math.max(0, p.rollCooldown - dt);

        //item timers; a frozen penguin can't steer, drive or use items until its timer runs out
        p.boost = Math.max(0, p.boost - dt);
        p.shield = Math.max(0, p.shield - dt);
        const frozen = p.frozen > 0;
        p.frozen = Math.max(0, p.frozen - dt);

        if (racing && p.ai && !frozen) aiDrive(p, dt);
        p.lane = THREE.MathUtils.clamp(p.lane, -5, 5);

        let cruise = p.speed * (1 + PRESENT_BOOST * p.presents) + (i === 0 ? (keys.up ? PLAYER_BOOST : 0) : p.ai ? aiBoost(p, racing ? dt : 0) : 0);
        if (p.ai) cruise = Math.min(cruise, aiSpeedCeiling(p));
        const target = cruise + (p.boost > 0 ? FISH_BOOST : 0);
        const gravity = p.slope < 0 ? 75 : 30;                      // downhill speeds you up more than uphill slows you
        if (racing && !frozen) {
            p.vel += (-p.slope * gravity + (target - p.vel) * 0.8) * dt;   // gravity along the slope, drive pulls back toward cruising speed
            p.vel = Math.max(p.vel, 4.5);
        }

        //flipper wag: swings out and in around a slightly-out resting angle, quicker the faster the penguin is going
        if (!frozen) p.flap += (6 + (racing ? p.vel : 0) * 1.2) * dt;   // gentle idle wag while waiting at the start
        for (const wing of p.mesh.userData.wings) {
            wing.rotation.z = wing.userData.side * (0.25 + 0.3 * Math.sin(p.flap));
        }

        if (racing && !frozen) {
            p.dist = Math.min(track_length, p.dist + p.vel * dt);
            if (p.dist === track_length && p.laps < TOTAL_LAPS) {
                p.laps++;
                p.dist = 0;
            }
        }
        stopAtPenguins(p, p.lastDist, p.lastLane);   // penguins are walls: stop against any it ran into, without moving them
        p.lastDist = p.dist;
        p.lastLane = p.lane;
        placeOnTrack(p);

        updatePenguinMatrix(p);
    }

    //collisions: ice, presents and mystery boxes (penguins against each other is handled as each one moves, above)
    for (const p of penguins) {
        const block = findCollision(p, obstacles);
        if (block) hitIce(p, block);

        const gift = findCollision(p, presents);
        if (gift) collectPresent(p, gift);

        if (!p.item) {   // a penguin already holding an item drives straight through the boxes
            const box = findCollision(p, mysteryBoxes);
            if (box) collectMysteryBox(p, box);
        }
    }

    //items in flight, then the bubble and ice that follow the penguins
    updateSnowballs(dt);
    updateBombs(dt);
    updateBlasts(dt);
    for (const p of penguins) updatePenguinEffects(p);

    //presents and mystery boxes spin and bob, picked-up boxes count down to coming back, shards fly and fade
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

    const placeText = place + ['th', 'st', 'nd', 'rd'][place % 10 < 4 && (place < 11 || place > 13) ? place % 10 : 0];
    if (placeText !== placeShown) {
        placeShown = placeText;
        placeBox.textContent = placeText;
    }
    drawMiniMap();

    if (player.laps !== lapsShown) {
        lapsShown = player.laps;
        laps.textContent = '⭐ ' + player.laps + ' / ' + TOTAL_LAPS + ' Laps';
    }
    if (player.laps === TOTAL_LAPS) giftDelay = Math.max(0, giftDelay - dt);
    giftPile.visible = player.laps === TOTAL_LAPS && giftDelay <= 0;
    christmasLight.visible = giftPile.visible;

 //when penguin hits presents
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


  

    chasePos.set(player.x - player.dir.x * 15, player.y + 8, player.z - player.dir.z * 15);
    chaseLook.set(player.x + player.dir.x * 9, player.y + 1 + player.slope * 9, player.z + player.dir.z * 9);
    if (racing) {
        camera.position.lerp(chasePos, 0.1);
        camera.lookAt(chaseLook);
    } else {
        //swing around the island while sinking toward the start line, then settle in behind the penguins
        const t = introTime / INTRO_TIME;
        const ease = t * t * (3 - 2 * t);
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
