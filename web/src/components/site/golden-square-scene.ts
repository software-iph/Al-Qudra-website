import type * as T from "three";

/*
 * The 3D scene behind the home hero: Golden Square, Benghazi, rebuilt from the 2026 drone survey
 * (source project: /3d in the brand folder, see its README).
 *
 * How the realism is paid for, cheaply:
 *  - light-*.jpg are Blender Cycles bakes on the model's second UV set: R = ambient occlusion,
 *    G = warm street/shop light, B = LED spill on the facade. Night is three texture reads, not 60 lamps.
 *  - glass reflects an environment captured from this scene's own sky and ground, per time of day,
 *    and shows simple lit rooms (interior mapping) at night.
 *  - the sun never moves, so its 4K shadow map is drawn once.
 *  - 300 cars, lamps and palms are instanced.
 * This file is only loaded in the browser, after first paint.
 */

export type SceneState = { focus: number; pin: { x: number; y: number } };
export type GoldenSquareScene = {
  render: (progress: number, time: number, mx: number, my: number) => SceneState;
  resize: (w: number, h: number) => void;
  dispose: () => void;
};

type Std = T.MeshStandardMaterial;

// Camera story. Front (sea side) is +z, the street corner with the best-known view is +x.
const K = [
  { p: 0.0, pos: [101, 1.0, 55], tgt: [32, 14.2, 2], fov: 45, day: 0 }, // street corner, late afternoon
  { p: 0.22, pos: [62, 7.5, 91], tgt: [10, 17.2, 0], fov: 50, day: 0.62 }, // pull back as light falls
  { p: 0.46, pos: [-18, 12, 99], tgt: [3, 17, 0], fov: 52, day: 1 }, // night, LED lines drawn
  { p: 0.62, pos: [24, 24, 46], tgt: [2, 21.6, 8], fov: 40, day: 1 }, // close on the 4th floor
  { p: 0.78, pos: [-34, 74, 178], tgt: [0, 6, 0], fov: 36, day: 1 }, // rise
  { p: 1.0, pos: [-52, 212, 262], tgt: [12, 0, 10], fov: 34, day: 1 }, // aerial: the ALQUDRA symbol
];
// Portrait screens stand closer and look at a part of the building; the copy covers the lower half.
const K_PORTRAIT = [
  { pos: [108, 2.4, 84], tgt: [36, 7, 2], fov: 60 },
  { pos: [66, 6, 82], tgt: [24, 13.5, 0], fov: 62 },
  { pos: [-12, 9, 93], tgt: [2, 15, 0], fov: 64 },
  { pos: [16, 25, 46], tgt: [1, 20.5, 8], fov: 52 },
  { pos: [-50, 118, 262], tgt: [2, 4, 8], fov: 48 },
  { pos: [-100, 330, 370], tgt: [-12, 0, 16], fov: 50 }, // the whole ring must fit a narrow screen
];
const SKY = {
  top: ["#3a70a3", "#071421"],
  mid: ["#a9bfd0", "#16324a"],
  haze: ["#3d2f1e", "#0d2a35"],
  ground: ["#b59a78", "#1b2731"],
} as const;
const SUN_DIR: [number, number, number] = [78, 52, 84];
const LED_COLOR = 0x08cf94; // the real building's emerald LEDs, nudged to the brand's Patina
const F4: [number, number, number] = [0, 22.5, 10.8]; // ALQUDRA's window on the 4th floor
const LIGHT_PEAK = { building: { warm: 1.07, led: 4.41 }, ground: { warm: 0.67, led: 0.08 } }; // printed by the bake
const GROUND_ATLAS = new Set(["Paving", "Asphalt", "Steps", "Grass"]);
const BUILDING_ATLAS = new Set(["White_Stucco", "Cream_Stucco", "Grey_Panel", "Dark_Render", "Black_Granite", "Roof", "Terrace"]);

const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const band = (p: number, a: number, b: number) => clamp((p - a) / (b - a));
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

const HASH = /* glsl */ `
  float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }`;
// Fractal noise is read from one small tiling texture (noiseData): the same look as computing it, at a fraction of the cost.
const NOISE = /* glsl */ `${HASH}
  uniform sampler2D uNoise;
  float fbm1(vec2 p){ return texture2D(uNoise, p / 8.).r; }
  float fbm(vec2 p){ return texture2D(uNoise, p / 8.).r * .62 + texture2D(uNoise, mat2(.8, .6, -.6, .8) * p / 13.7 + .37).r * .38; }`;

/** Five octaves of tiling value noise, N x N. */
function noiseData(N: number) {
  const out = new Uint8Array(N * N);
  const sum = new Float32Array(N * N);
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let o = 0, cells = 8, amp = 0.5; o < 5; o++, cells *= 2, amp /= 2) {
    const g = Float32Array.from({ length: cells * cells }, rnd);
    const at = (x: number, y: number) => g[(y % cells) * cells + (x % cells)];
    for (let y = 0; y < N; y++) {
      const v = (y / N) * cells;
      const y0 = Math.floor(v);
      const fy = (v - y0) * (v - y0) * (3 - 2 * (v - y0));
      for (let x = 0; x < N; x++) {
        const u = (x / N) * cells;
        const x0 = Math.floor(u);
        const fx = (u - x0) * (u - x0) * (3 - 2 * (u - x0));
        const a = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * fx;
        const b = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * fx;
        sum[y * N + x] += amp * (a + (b - a) * fy);
      }
    }
  }
  for (let k = 0; k < out.length; k++) out[k] = Math.min(255, sum[k] * 255);
  return out;
}

export async function createGoldenSquareScene(canvas: HTMLCanvasElement, opts: { model: string; small: boolean; rtl: boolean; cancelled: () => boolean }): Promise<GoldenSquareScene | null> {
  const [THREE, { GLTFLoader }, { DRACOLoader }, { EffectComposer }, { RenderPass }, { UnrealBloomPass }, { OutputPass }, { ShaderPass }] = await Promise.all([
    import("three"),
    import("three/examples/jsm/loaders/GLTFLoader.js"),
    import("three/examples/jsm/loaders/DRACOLoader.js"),
    import("three/examples/jsm/postprocessing/EffectComposer.js"),
    import("three/examples/jsm/postprocessing/RenderPass.js"),
    import("three/examples/jsm/postprocessing/UnrealBloomPass.js"),
    import("three/examples/jsm/postprocessing/OutputPass.js"),
    import("three/examples/jsm/postprocessing/ShaderPass.js"),
  ]);
  if (opts.cancelled()) return null;
  const { small, rtl } = opts;

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: small, powerPreference: "high-performance" }); // throws without WebGL
  const maxRatio = small ? 1.5 : 1.75;
  let ratio = Math.min(window.devicePixelRatio, maxRatio);
  renderer.setPixelRatio(ratio);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;

  const [modelPath, query] = opts.model.split("?");
  const base = modelPath.replace(/[^/]+$/, "");
  const v = query ? `?${query}` : ""; // version tag from the server, so a rebuild is never hidden by the browser cache
  const draco = new DRACOLoader().setDecoderPath("/draco/");
  const texLoader = new THREE.TextureLoader();
  const light = (n: string) =>
    texLoader.loadAsync(`${base}light-${n}${small ? "-sm" : ""}.jpg${v}`).then((t) => {
      t.flipY = false;
      t.colorSpace = THREE.NoColorSpace;
      t.anisotropy = 4;
      return t;
    });
  // The colour photo (ground-day) ships as WebP (smaller); ground-aux holds data per channel, so it stays JPEG.
  const groundMap = (n: string, ext = "jpg") =>
    texLoader.loadAsync(`${base}${n}.${ext}${v}`).then((t) => {
      t.colorSpace = n === "ground-aux" ? THREE.NoColorSpace : THREE.SRGBColorSpace;
      t.anisotropy = 8;
      return t;
    });
  // where the background blur leaves the scene sharp: the plot and the roads the model carries on beyond it (3d/ground.py)
  const focusMap = () =>
    texLoader.loadAsync(`${base}focus.png${v}`).then((t) => {
      t.colorSpace = THREE.NoColorSpace;
      return t;
    });
  const loaded = await Promise.all([new GLTFLoader().setDRACOLoader(draco).loadAsync(opts.model), light("building"), light("ground"), groundMap(`ground-day${small ? "-sm" : ""}`, "webp"), groundMap("ground-aux"), focusMap()]).catch(() => null);
  draco.dispose();
  if (!loaded || opts.cancelled()) {
    renderer.dispose();
    if (!loaded) throw new Error("hero model failed to load");
    return null;
  }
  const [gltf, lightBuilding, lightGround, gDay, gAux, gFocus] = loaded;
  const disposables: { dispose: () => void }[] = [lightBuilding, lightGround, gDay, gAux, gFocus, renderer];

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(45, 1, 1, 4000);
  const c2 = (p: readonly [string, string]) => [new THREE.Color(p[0]), new THREE.Color(p[1])] as const;
  const cTop = c2(SKY.top);
  const cMid = c2(SKY.mid);
  const cHaze = c2(SKY.haze);
  const cGround = c2(SKY.ground);
  const sunDir = new THREE.Vector3(...SUN_DIR).normalize();

  const noise = new THREE.DataTexture(noiseData(256), 256, 256, THREE.RedFormat);
  noise.wrapS = noise.wrapT = THREE.RepeatWrapping;
  noise.magFilter = THREE.LinearFilter;
  noise.minFilter = THREE.LinearMipmapLinearFilter;
  noise.generateMipmaps = true;
  noise.needsUpdate = true;
  disposables.push(noise);

  // ---- Sky: gradient, warm horizon towards the sun, thin cirrus, a few stars and the city's glow at night ----
  const skyU = { top: { value: new THREE.Color() }, mid: { value: new THREE.Color() }, haze: { value: new THREE.Color() }, night: { value: 0 }, sun: { value: sunDir }, uNoise: { value: noise } };
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: skyU,
    vertexShader: "varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }",
    fragmentShader: `uniform vec3 top, mid, haze, sun; uniform float night; varying vec3 vP; ${NOISE}
      void main(){
        vec3 d = normalize(vP); float h = max(d.y, 0.);
        vec3 c = mix(mid, top, pow(smoothstep(0., .75, h), .62));
        float s = max(dot(normalize(vec3(d.x, d.y * .6, d.z)), sun), 0.);
        c += haze * exp(-h * 9.) * (1. + 1.6 * pow(s, 3.) * (1. - night));
        vec2 q = d.xz / (h + .16);
        float cl = smoothstep(.50, .86, fbm(q * vec2(.9, 2.1) + 3.)) * smoothstep(.02, .22, h) * smoothstep(1., .35, h);
        c = mix(c, mix(vec3(.95, .93, .90), vec3(.05, .09, .12), night), cl * mix(.42, .30, night));
        vec2 g = vec2(atan(d.z, d.x) * 140., d.y * 260.); float r = h21(floor(g));
        c += vec3(.8, .9, 1.) * smoothstep(.16, 0., length(fract(g) - .5)) * step(.988, r) * (r - .988) * 60. * night * smoothstep(.14, .5, h);
        gl_FragColor = vec4(c, 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(2400, 48, 24), skyMat);
  sky.renderOrder = 9; // after the building, so hidden sky costs nothing
  scene.add(sky);

  // ---- Open ground: the real streets, yards, scrub, beach and sea around the site, painted from OpenStreetMap (3d/ground.py) ----
  const groundU = { soil: { value: new THREE.Color() }, mid: skyU.mid, haze: skyU.haze, night: skyU.night, warm: { value: 0 }, uNoise: skyU.uNoise, gDay: { value: gDay }, gAux: { value: gAux } };
  const groundMat = new THREE.ShaderMaterial({
    uniforms: groundU,
    vertexShader: "varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }",
    fragmentShader: `uniform vec3 soil, mid, haze; uniform float night; uniform sampler2D gDay, gAux; varying vec3 vW; ${NOISE}
      void main(){
        vec2 uv = vec2(vW.x + 1200., 1200. - vW.z) / 2400.;
        float edge = smoothstep(0., .05, min(min(uv.x, 1. - uv.x), min(uv.y, 1. - uv.y)));
        float n = fbm(vW.xz * .035), m = fbm1(vW.xz * .45 + 9.);
        vec3 sand = vec3(.56, .45, .30) * (.82 + .3 * n);
        vec3 alb = mix(sand, texture2D(gDay, uv).rgb, edge) * (.9 + .2 * m);
        vec3 aux = texture2D(gAux, uv).rgb;
        alb /= mix(vec3(1.), vec3(.69, .69, .72), aux.b * pow(night, .5) * edge); // night: no sun shadows
        float sea = mix(step(uv.y, 0.), smoothstep(.35, .65, aux.g), edge);
        // lit like the site's own ground: low warm sun by day, cool moonlight at night, sodium pools along the streets
        vec3 c = alb * mix(vec3(.80, .74, .66), vec3(.030, .034, .044), pow(night, .7));
        c += alb * vec3(1., .70, .42) * aux.r * aux.r * 1.6 * night * edge;
        // the sea: depth colour, sky reflection at grazing angles, a little swell
        vec3 v = normalize(cameraPosition - vW);
        float fr = .04 + .96 * pow(1. - max(v.y, 0.), 5.);
        float sw = fbm(vW.xz * vec2(.05, .11) + n) - .5;
        vec3 water = mix(vec3(.012, .085, .11), vec3(.004, .012, .022), night) * (1. + sw * .5);
        water = mix(water, mid + haze * .6, clamp(fr + sw * .15, 0., 1.) * .85);
        c = mix(c, water, sea);
        float d = distance(vW, cameraPosition);
        c = mix(c, mid + haze, 1. - exp(-pow(d * .00125, 1.5)));
        gl_FragColor = vec4(c, 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const ground = new THREE.Mesh(new THREE.CircleGeometry(2300, 64), groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -1.05;
  ground.renderOrder = 8;
  scene.add(ground);
  scene.fog = new THREE.FogExp2(0xffffff, 0.00085);

  // ---- Lights ----
  const hemi = new THREE.HemisphereLight(0xffffff, 0xffffff, 1);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffe0b8, 3);
  sun.position.set(...SUN_DIR).multiplyScalar(1.6);
  sun.castShadow = true;
  sun.shadow.mapSize.setScalar(small ? 2048 : 4096);
  Object.assign(sun.shadow.camera, { left: -112, right: 112, top: 74, bottom: -74, near: 20, far: 460 });
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.22;
  sun.shadow.radius = 1.6;
  scene.add(sun);

  // ---- Environment captures for the reflections, one per time of day ----
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  const envSky = new THREE.Mesh(sky.geometry, skyMat);
  const envGround = new THREE.Mesh(
    new THREE.CircleGeometry(900, 48),
    new THREE.ShaderMaterial({
      uniforms: groundU,
      vertexShader: "varying vec3 vW; void main(){ vW = (modelMatrix * vec4(position, 1.)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.); }",
      fragmentShader: `uniform vec3 soil, mid, haze; uniform float night, warm; varying vec3 vW; ${NOISE}
        void main(){
          float d = length(vW.xz);
          vec3 c = mix(soil * .62, soil, smoothstep(30., 90., d)) * (.7 + .6 * fbm(vW.xz * .05));
          vec2 g = vW.xz / 14.; float lamp = smoothstep(.12, .02, length(fract(g) - .5)) * step(.35, h21(floor(g)));
          c += vec3(1., .58, .24) * (lamp * 2.6 + .10) * warm * smoothstep(240., 20., d);
          gl_FragColor = vec4(mix(c, mid + haze, smoothstep(150., 800., d)), 1.);
        }`,
    }),
  );
  envGround.rotation.x = -Math.PI / 2;
  envGround.position.y = -16;
  envScene.add(envSky, envGround);
  const ENV_STEPS = small ? 4 : 9;
  const setSky = (n: number) => {
    skyU.top.value.lerpColors(cTop[0], cTop[1], n);
    skyU.mid.value.lerpColors(cMid[0], cMid[1], n);
    skyU.haze.value.lerpColors(cHaze[0], cHaze[1], n);
    groundU.soil.value.lerpColors(cGround[0], cGround[1], Math.pow(n, 0.7));
    skyU.night.value = n;
    groundU.warm.value = band(n, 0.3, 1);
  };
  const envs = Array.from({ length: ENV_STEPS }, (_, i) => {
    setSky(i / (ENV_STEPS - 1));
    const rt = pmrem.fromScene(envScene, 0, 1, 2600);
    disposables.push(rt);
    return rt.texture;
  });
  pmrem.dispose();

  // ---- Material upgrades ----
  const U = {
    draw: { value: 0 }, glow: { value: 0 }, time: { value: 0 }, ring: { value: 0 }, focus: { value: 0 }, night: skyU.night, warm: { value: 0 }, led: { value: 0 },
  };
  const ledColor = new THREE.Color(LED_COLOR);
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());

  const patchAtlas = (m: Std, ground: boolean) => {
    const peak = ground ? LIGHT_PEAK.ground : LIGHT_PEAK.building;
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, { uLight: { value: ground ? lightGround : lightBuilding }, uWarm: U.warm, uLed: U.led, uLedC: { value: ledColor } });
      s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nattribute vec2 uv1; varying vec2 vLight;").replace("#include <uv_vertex>", "#include <uv_vertex>\nvLight = uv1;");
      s.fragmentShader = s.fragmentShader
        .replace("#include <common>", "#include <common>\nvarying vec2 vLight; uniform sampler2D uLight; uniform float uWarm, uLed; uniform vec3 uLedC;")
        .replace(
          "#include <aomap_fragment>",
          `vec3 baked = texture2D(uLight, vLight).rgb;
          float ao = mix(baked.r, baked.r * baked.r, .45);
          reflectedLight.indirectDiffuse *= ao;
          reflectedLight.indirectSpecular *= mix(.35, 1., ao);
          reflectedLight.indirectDiffuse += diffuseColor.rgb * (vec3(1., .67, .34) * baked.g * baked.g * ${peak.warm.toFixed(2)} * uWarm${ground ? " * 1.5" : ""} + uLedC * baked.b * baked.b * ${peak.led.toFixed(2)} * uLed);`,
        );
    };
    m.customProgramCacheKey = () => (ground ? "atlas-g" : "atlas-b");
  };

  // Reflective glass with rooms behind it. The vertex colour carries (room seed, pane seed).
  // Mirrors get the environment set directly: scene.environment ignores a material's envMapIntensity.
  const mirrors: { m: Std; day: number }[] = [];
  const patchGlass = (m: Std, shop: boolean, fourth: boolean) => {
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, { uNight: U.night, uFocus: U.focus });
      s.vertexShader = s.vertexShader
        .replace("#include <common>", "#include <common>\nattribute vec4 color; varying vec4 vRoom; varying vec3 vWp; varying vec3 vWn;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvRoom = color; vWp = (modelMatrix * vec4(transformed, 1.)).xyz; vWn = normalize(mat3(modelMatrix) * objectNormal);");
      s.fragmentShader = s.fragmentShader
        .replace(
          "#include <common>",
          `#include <common>
          varying vec4 vRoom; varying vec3 vWp; varying vec3 vWn; uniform float uNight, uFocus;
          float rh(float x){ return fract(sin(x * 91.7 + 13.1) * 4375.5); }
          vec3 room(vec3 wp, vec3 n, float seed){
            vec3 t = normalize(cross(vec3(0., 1., 0.), n)), v = normalize(wp - cameraPosition);
            vec3 d = vec3(dot(v, t), v.y, max(-dot(v, n), .05));
            vec3 size = vec3(4.4, ${shop ? "4.4" : "3.82"}, ${shop ? "7.0" : "5.5"});
            vec3 p = vec3(dot(wp, t), wp.y - ${shop ? "0." : "1.0"}, 0.);
            float cell = floor(p.x / size.x); p.xy = mod(p.xy, size.xy);
            vec3 inv = 1. / d, far = (step(0., d) * size - p) * inv;
            float k = min(min(far.x, far.y), far.z); vec3 h = p + d * k;
            float depth = 1. - .5 * h.z / size.z;
            vec3 warm = mix(vec3(1., .56, .24), vec3(1., .80, .54), rh(seed + cell));
            vec3 c = vec3(.42);
            if (k == far.y) { c = d.y > 0. ? vec3(.62) + 2.4 * step(.32, h.x / size.x) * step(h.x / size.x, .68) * step(.5, fract(h.z * .55)) : vec3(.16); }
            else if (k == far.z) { c = vec3(.50) * (.75 + .5 * step(.55, rh(floor(h.x * 1.3) + seed * 7.))) * smoothstep(0., 1.1, h.y); }
            else c = vec3(.36) * smoothstep(0., .8, h.y);
            return c * warm * depth;
          }`,
        )
        .replace(
          "#include <emissivemap_fragment>",
          `#include <emissivemap_fragment>
          diffuseColor.rgb *= mix(.82, 1.2, vRoom.g); // no two panes sit quite in plane
          float lit = ${shop ? "step(.3, vRoom.r) + .16" : "step(.66, vRoom.r)"};
          vec3 wn = normalize(vWn); vec3 inside = room(vWp, wn, vRoom.r * 31.);
          totalEmissiveRadiance += inside * lit * smoothstep(.35, .95, uNight) * ${shop ? ".85" : ".60"};
          ${fourth ? "totalEmissiveRadiance += (inside * .55 + .10) * vec3(.42, .95, .84) * uFocus * 1.5;" : ""}`,
        );
    };
    m.customProgramCacheKey = () => `glass-${shop}-${fourth}`;
    if (!shop) m.color.set(0xb4c4cf); // the real panes mirror a pale sky
    mirrors.push({ m, day: shop ? 0.75 : 1.3 });
  };

  const strip: Std[] = [];
  const ledOff = new THREE.Color(0xd8dedc); // an unlit strip all but disappears on the white blades
  const ledOn = new THREE.Color(0x10231d);
  const patchLED = (m: Std) => {
    strip.push(m);
    m.emissive = ledColor.clone();
    m.emissive.r = -0.3; // filmic tone mapping bleaches bright greens to mint; this keeps the real emerald
    m.emissiveIntensity = 1.25;
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, { uDraw: U.draw, uGlow: U.glow, uTime: U.time, uFocus: U.focus });
      s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying vec2 vLed;").replace("#include <uv_vertex>", "#include <uv_vertex>\nvLed = uv;");
      s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec2 vLed; uniform float uDraw, uGlow, uTime, uFocus;").replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
        float reach = uDraw * 1.75 - (1. - vLed.x) * .75;                        // lines climb each blade, from the corner inwards
        float on = smoothstep(vLed.y - .04, vLed.y + .01, reach);
        float wave = .86 + .14 * sin(uTime * 1.3 - vLed.x * 14. + vLed.y * 3.);
        totalEmissiveRadiance *= on * uGlow * wave * (1. - .35 * uFocus);`,
      );
    };
  };
  const patchRing = (m: Std) => {
    m.emissive = new THREE.Color(0x4fb3a5);
    m.emissiveIntensity = 0.55;
    m.transparent = true; // light laid on the ground, not a slab
    m.opacity = 0.9;
    m.fog = false;
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, { uRing: U.ring, uGlow: U.glow });
      s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vW;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvW = (modelMatrix * vec4(transformed, 1.)).xyz;");
      s.fragmentShader = s.fragmentShader
        .replace(
          "#include <common>",
          `#include <common>
          varying vec3 vW; uniform float uRing, uGlow;
          float ringT(){ float a = atan(-vW.z, vW.x) - radians(-17.7); return mod(a, 6.2831853) / 6.2831853; }`,
        )
        .replace("#include <clipping_planes_fragment>", "#include <clipping_planes_fragment>\nfloat rt = ringT(); if (rt > uRing) discard;")
        .replace(
          "#include <emissivemap_fragment>",
          `#include <emissivemap_fragment>
          float front = smoothstep(.035, 0., uRing - rt) * step(uRing, .999);
          totalEmissiveRadiance *= .25 + uGlow + front * 3.;`,
        );
    };
  };
  // Distant blocks: a scatter of lit windows after dark.
  // Benghazi's low villas: few, small windows; a handful lit at night, warm lamp light washing the lower walls; haze softens the distance
  const patchCity = (m: Std) => {
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, { uNight: U.night });
      s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vWp; varying vec3 vWn;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvWp = (modelMatrix * vec4(transformed, 1.)).xyz; vWn = objectNormal;");
      s.fragmentShader = s.fragmentShader
        .replace("#include <common>", `#include <common>\nvarying vec3 vWp; varying vec3 vWn; uniform float uNight; ${HASH}`)
        .replace(
          "#include <emissivemap_fragment>",
          `#include <emissivemap_fragment>
        vec2 w = vec2(dot(vWp.xz, abs(vWn.x) > .5 ? vec2(0., 1.) : vec2(1., 0.)) / 3.6, (vWp.y + 1.02) / 3.35); vec2 f = abs(fract(w) - vec2(.5, .55));
        float side = step(abs(vWn.y), .5), seed = h21(floor(w) + floor(vWp.xz / 13.));
        float win = step(f.x, .17) * step(f.y, .16) * side * step(.42, seed);
        diffuseColor.rgb *= (1. - .55 * win * (1. - uNight)) * mix(.62, 1., smoothstep(-1.02, 2.6, vWp.y) * side + (1. - side));
        totalEmissiveRadiance += mix(vec3(1., .60, .28), vec3(.95, .9, .8), step(.8, h21(floor(w) + 3.))) * win * step(.8, seed) * (.8 + .5 * h21(floor(w) + 7.)) * uNight;
        totalEmissiveRadiance += diffuseColor.rgb * vec3(1., .62, .32) * (.35 + .65 * side) * exp(-(vWp.y + 1.02) * .22) * uNight * .2;`,
        )
        .replace("#include <fog_fragment>", `#include <fog_fragment>\n        gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, smoothstep(${small ? "60., 450." : "120., 650."}, distance(vWp, cameraPosition)) * ${small ? ".8" : ".66"});`); // phones have no blur pass: more haze instead
    };
  };

  // ---- Sort the model: building meshes stay, repeated props become instances ----
  const root = gltf.scene;
  root.updateMatrixWorld(true);
  const under = (o: T.Object3D, name: string) => {
    for (let p: T.Object3D | null = o; p; p = p.parent) if (p.name === name || p.name.startsWith(name + "_0")) return true;
    return false;
  };
  const tintOf = (o: T.Object3D) => {
    for (let p: T.Object3D | null = o; p; p = p.parent) if (typeof p.userData.tint === "string") return p.userData.tint as string;
    return null;
  };
  const patched = new Map<string, Std>();
  const lamps: Std[] = [];
  const floor4: Std[] = [];
  const upgrade = (src: Std, fourth: boolean): Std => {
    const key = `${src.name}|${fourth}`;
    const done = patched.get(key);
    if (done) return done;
    // car paint: a lacquered clear coat over the (per-car tinted) base colour, as real paint reads in low sun
    const m: Std =
      src.name === "Car_Paint"
        ? new THREE.MeshPhysicalMaterial({ name: src.name, color: src.color, roughness: 0.42, metalness: 0.1, clearcoat: 1, clearcoatRoughness: 0.07 })
        : src.clone();
    patched.set(key, m);
    disposables.push(m);
    for (const t of [m.map, m.normalMap, m.roughnessMap]) if (t) t.anisotropy = aniso;
    m.vertexColors = m.name === "City" || m.name === "City_Roof";
    if (m.name === "Glass") patchGlass(m, false, fourth);
    else if (m.name === "Glass_Ground") patchGlass(m, true, false);
    else if (m.name === "LED") patchLED(m);
    else if (m.name === "Brand_Ring") patchRing(m);
    else if (m.name === "City" || m.name === "City_Roof") patchCity(m);
    else if (BUILDING_ATLAS.has(m.name)) patchAtlas(m, false);
    else if (GROUND_ATLAS.has(m.name)) patchAtlas(m, true);
    else if (m.name === "Lamp") {
      m.emissive = new THREE.Color(0xffb45e);
      lamps.push(m);
    } else if (m.name === "Car_Paint" || m.name === "Car_Glass" || m.name === "Car_Alloy") {
      mirrors.push({ m, day: m.name === "Car_Paint" ? 0.8 : 1.0 });
    } else if (m.name === "Palm_Leaf") m.side = THREE.DoubleSide;
    if (fourth && m.name !== "Glass") {
      m.emissive = new THREE.Color(0x6fc1b6);
      m.emissiveIntensity = 0;
      floor4.push(m);
    }
    return m;
  };

  const groups = new Map<string, { geo: T.BufferGeometry; mat: Std; items: { m: T.Matrix4; tint: string | null }[] }>();
  const keep = new THREE.Group();
  root.traverse((o) => {
    const mesh = o as T.Mesh;
    if (!mesh.isMesh) return;
    const src = mesh.material as Std;
    if (under(mesh, "Props")) {
      const key = `${mesh.geometry.uuid}|${src.name}`;
      const g = groups.get(key) ?? { geo: mesh.geometry, mat: upgrade(src, false), items: [] };
      g.items.push({ m: mesh.matrixWorld.clone(), tint: src.name === "Car_Paint" ? tintOf(mesh) : null });
      groups.set(key, g);
      return;
    }
    const n = new THREE.Mesh(mesh.geometry, upgrade(src, under(mesh, "Floor_4")));
    n.matrixAutoUpdate = false;
    n.matrix.copy(mesh.matrixWorld);
    const flat = ["LED", "Brand_Ring", "City", "Paint_White", "Lamp", "City_Roof"].includes(src.name) || under(mesh, "Marks") || under(mesh, "Ground");
    n.castShadow = !flat;
    n.receiveShadow = src.name !== "LED" && src.name !== "Brand_Ring";
    keep.add(n);
  });
  const col = new THREE.Color();
  for (const { geo, mat, items } of groups.values()) {
    const im = new THREE.InstancedMesh(geo, mat, items.length);
    items.forEach((it, i) => {
      im.setMatrixAt(i, it.m);
      if (it.tint) im.setColorAt(i, col.set(it.tint));
    });
    im.castShadow = mat.name !== "Lamp";
    im.receiveShadow = true;
    im.computeBoundingSphere();
    keep.add(im);
  }
  scene.add(keep);
  keep.traverse((o) => {
    const g = (o as T.Mesh).geometry;
    if (g) disposables.push(g);
  });

  // ---- Post: multisampled, with a restrained bloom for the LEDs ----
  const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4, depthTexture: new THREE.DepthTexture(1, 1, THREE.UnsignedIntType) });
  const composer = small ? null : new EffectComposer(renderer, target);
  const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0, 0.32, 0.9);
  // The town around the site is context, not subject: everything beyond the Golden Square plot goes soft with distance
  // (a lens-like background blur), so the surroundings never ask to be read in detail. The site and the sky stay sharp,
  // and so do the roads the model carries on beyond the plot, fading out only where the model's road ends (tFocus).
  const softShader = {
    uniforms: {
      tDiffuse: { value: null },
      tDepth: { value: null },
      tFocus: { value: null as T.Texture | null },
      projInv: { value: new THREE.Matrix4() },
      camWorld: { value: new THREE.Matrix4() },
      dir: { value: new THREE.Vector2(1, 0) },
      maxR: { value: 10 },
      second: { value: 0 },
    },
    vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }",
    fragmentShader: `
      uniform sampler2D tDiffuse, tDepth, tFocus; uniform mat4 projInv, camWorld; uniform vec2 dir; uniform float maxR, second; varying vec2 vUv;
      float softAt(vec2 uv) {
        float z = texture2D(tDepth, uv).x;
        vec4 v = projInv * vec4(uv * 2. - 1., z * 2. - 1., 1.); v /= v.w;
        if (length(v.xyz) > 2000.) return 0.; // the sky dome
        vec3 w = (camWorld * v).xyz;
        vec2 b = vec2(w.x, 487.2 + w.z); // site plan: arc of radius 500 m about (0, 487.2) in Blender metres
        vec2 q = abs(vec2(atan(b.x, b.y) * 500., length(b) - 498.5)) - vec2(175., 98.5);
        float d = length(max(q, 0.)) + min(max(q.x, q.y), 0.);
        vec2 f = vec2(w.x + 600., 600. - w.z) / 1200.; // focus map: +-600 m, top row inland, as the ground maps
        float sharp = all(greaterThan(f, vec2(0.))) && all(lessThan(f, vec2(1.))) ? texture2D(tFocus, f).r : 0.;
        return smoothstep(-5., 50., d) * (1. - sharp) * (1. - smoothstep(70., 130., w.y));
      }
      // first pass: blur amount from depth, handed on in alpha; second pass: read it back from alpha
      float amount(vec2 uv) { return second > .5 ? texture2D(tDiffuse, uv).a : softAt(uv); }
      void main() {
        vec4 base = texture2D(tDiffuse, vUv);
        float c = amount(vUv);
        if (c < .02) { gl_FragColor = vec4(base.rgb, second > .5 ? 1. : c); return; }
        vec3 acc = base.rgb; float ws = 1.;
        for (int i = 1; i <= 12; i++) {
          float f = float(i) / 12., g = exp(-f * f * 2.5);
          for (int k = -1; k <= 1; k += 2) {
            vec2 uv = vUv + dir * float(k) * f * c * maxR;
            float w = g * smoothstep(0., .35, amount(uv)); // never pull the sharp site into the blur
            acc += texture2D(tDiffuse, uv).rgb * w; ws += w;
          }
        }
        gl_FragColor = vec4(acc / ws, second > .5 ? 1. : c);
      }`,
  };
  // Two separable passes (across, then down) give a smooth lens blur. Only the first reads the scene depth
  // (the second draws into that very target, so it must not sample its depth); it passes the blur amount on in alpha.
  const softX = new ShaderPass(softShader);
  const softY = new ShaderPass(softShader);
  softY.uniforms.second.value = 1;
  softX.uniforms.tFocus.value = softY.uniforms.tFocus.value = gFocus;
  const runX = softX.render.bind(softX);
  softX.render = (r, write, read, dt, mask) => {
    softX.uniforms.tDepth.value = read.depthTexture;
    softX.uniforms.projInv.value.copy(camera.projectionMatrixInverse); // ShaderPass clones uniforms, so follow the camera here
    softX.uniforms.camWorld.value.copy(camera.matrixWorld);
    runX(r, write, read, dt, mask);
  };
  if (composer) {
    composer.addPass(new RenderPass(scene, camera));
    composer.addPass(softX);
    composer.addPass(softY);
    composer.addPass(bloom);
    composer.addPass(new OutputPass());
    disposables.push(composer, target, bloom, softX, softY);
  }

  const v3 = new THREE.Vector3();
  const t3 = new THREE.Vector3();
  const tmp = new THREE.Vector3();
  const f4 = new THREE.Vector3(...F4);
  let W = 1;
  let H = 1;

  const resize = (w: number, h: number) => {
    W = w;
    H = h;
    renderer.setPixelRatio(ratio);
    renderer.setSize(w, h, false);
    composer?.setPixelRatio(ratio);
    composer?.setSize(w, h);
    bloom.setSize((w * ratio) / 2, (h * ratio) / 2); // the glow is soft anyway; a quarter of the cost
    softX.uniforms.dir.value.set(1 / (w * ratio), 0);
    softY.uniforms.dir.value.set(0, 1 / (h * ratio));
    softX.uniforms.maxR.value = softY.uniforms.maxR.value = h * ratio * 0.012;
    camera.aspect = w / h;
    reframe();
    // Landscape (phones held sideways too): slide the building away from the copy (start side). Portrait: building up, copy below.
    if (w >= h) camera.setViewOffset(w, h, (rtl ? 1 : -1) * w * 0.14, 0, w, h);
    else camera.setViewOffset(w, h, 0, h * 0.2, w, h);
    camera.updateProjectionMatrix();
  };

  // Frame-time watchdog: on integrated graphics trade resolution first, then the glow pass; never the story.
  let lastT = 0;
  let lastP = -1;
  let glow = true;
  const recent: number[] = [];
  const floorRatio = Math.min(ratio, 0.9);
  let calm = 0;
  let retries = 2;
  const watch = (time: number) => {
    const dt = time - lastT;
    lastT = time;
    if (dt <= 0 || dt > 250) return; // first frame after a pause, or a background tab
    recent.push(dt);
    if (recent.length < 24) return;
    const median = recent.sort((a, b) => a - b)[12];
    recent.length = 0;
    if (median < 23) {
      // The first seconds can be slow while a laptop's GPU wakes up: climb back once it keeps pace.
      const best = Math.min(window.devicePixelRatio, maxRatio);
      calm = median < 18 ? calm + 1 : 0;
      if (calm >= 4 && ratio < best && retries > 0) {
        calm = 0;
        retries--;
        ratio = Math.min(best, ratio * 1.2);
        resize(W, H);
      }
      return;
    }
    calm = 0;
    if (ratio > floorRatio) {
      ratio = Math.max(floorRatio, ratio * Math.max(0.7, Math.sqrt(18 / median)));
      resize(W, H);
    } else if (median > 30) glow = false;
  };

  // Narrow screens need more distance to keep the same width in frame.
  // English headlines are wider: the last view leaves them more room.
  const story = rtl ? K : K.map((f, i) => (i === K.length - 1 ? { ...f, pos: [-72, 229, 283], tgt: [-6, 0, 10] } : f));
  let path = story;
  const reframe = () => {
    if (camera.aspect >= 2) return void (path = story);
    if (camera.aspect >= 1.3) {
      // 4:3 to 16:9 (tablets in landscape, laptops, most desktops): the copy column takes more of the width, so the last aerial
      // steps back and slides the ring towards the far side to keep it whole and clear of the headline.
      const t = Math.min(1, (2 - camera.aspect) / 0.7);
      const k = 1 + 0.38 * t;
      const side = (rtl ? 1 : -1) * 34 * t;
      path = story.map((f, i) => (i === story.length - 1 ? { ...f, pos: f.pos.map((v, c) => f.tgt[c] + (v - f.tgt[c]) * k + (c === 0 ? side : 0)), tgt: f.tgt.map((v, c) => v + (c === 0 ? side : 0)) } : f));
      return;
    }
    const k = Math.pow(1.3 / camera.aspect, 0.85);
    path = (camera.aspect < 1 ? K : story).map((f, i) => (camera.aspect < 1 && K_PORTRAIT[i] ? { ...f, ...K_PORTRAIT[i] } : { ...f, pos: f.pos.map((v, c) => f.tgt[c] + (v - f.tgt[c]) * k) }));
    // Tablets in portrait set the copy wider and higher than phones: slide the last aerial forward so the ring sits above it.
    const t = Math.min(1, Math.max(0, (camera.aspect - 0.5) / 0.3));
    if (camera.aspect < 1 && t > 0) {
      const last = path[path.length - 1];
      const dz = 70 * t;
      path[path.length - 1] = { ...last, pos: [last.pos[0], last.pos[1], last.pos[2] + dz], tgt: [last.tgt[0], last.tgt[1], last.tgt[2] + dz] };
    }
  };

  let first = true;
  const render = (p: number, time: number, mx: number, my: number): SceneState => {
    if (time && p !== lastP) watch(time); // only judge frames that were drawn back to back
    else lastT = time;
    lastP = p;
    let i = 0;
    while (i < K.length - 2 && p > K[i + 1].p) i++;
    const a = path[i];
    const b = path[i + 1];
    const t = ease(clamp((p - a.p) / (b.p - a.p)));
    v3.fromArray(a.pos).lerp(tmp.fromArray(b.pos), t);
    t3.fromArray(a.tgt).lerp(tmp.fromArray(b.tgt), t);
    if (rtl && p < 0.22) {
      // Arabic copy sits on the right: open from the mirrored side so the building keeps its place
      const k = 1 - ease(clamp(p / 0.22));
      v3.x = v3.x * (1 - k) + -v3.x * k;
      t3.x = t3.x * (1 - k) + -t3.x * k;
    }
    const n = a.day + (b.day - a.day) * t;
    camera.position.copy(v3);
    const sway = p < 0.1 ? 0.35 : 1;
    camera.position.x += mx * 6 * sway;
    camera.position.y = Math.max(0.9, camera.position.y - my * 3 * sway);
    camera.fov = a.fov + (b.fov - a.fov) * t;
    camera.updateProjectionMatrix();
    camera.lookAt(t3);

    setSky(n);
    const fog = scene.fog as T.FogExp2;
    fog.color.copy(skyU.mid.value).add(skyU.haze.value);
    fog.density = 0.00085 * (1 - 0.35 * band(p, 0.78, 1));
    scene.environment = envs[Math.round(n * (ENV_STEPS - 1))];
    scene.environmentIntensity = 0.62 - 0.16 * n;
    for (const g of mirrors) {
      g.m.envMap = scene.environment;
      g.m.envMapIntensity = g.day + (0.5 - g.day) * n;
    }
    sun.intensity = 3.7 * Math.pow(1 - n, 1.4) + 0.16 * n;
    sun.color.setRGB(1 - 0.42 * n, 0.86 - 0.12 * n, 0.69 + 0.31 * n);
    hemi.intensity = 0.55 * (1 - n) + 0.22 * n;
    hemi.color.setRGB(0.66 - 0.2 * n, 0.8 - 0.1 * n, 1);
    hemi.groundColor.setRGB(0.62 * (1 - n) + 0.05, 0.5 * (1 - n) + 0.06, 0.38 * (1 - n) + 0.08);
    renderer.toneMappingExposure = 0.92 + 0.16 * n;
    bloom.strength = 0.2 * band(n, 0.2, 1);
    bloom.enabled = glow && bloom.strength > 0;

    U.draw.value = band(p, 0.18, 0.44);
    U.glow.value = band(p, 0.14, 0.32);
    U.focus.value = band(p, 0.5, 0.58) * (1 - band(p, 0.74, 0.82));
    U.ring.value = band(p, 0.74, 0.97);
    U.time.value = time / 1000;
    U.warm.value = 2.6 * band(n, 0.35, 0.95);
    U.led.value = 1.1 * U.glow.value * Math.pow(U.draw.value, 1.5) * (1 - 0.3 * U.focus.value);
    const f = U.focus.value;
    strip.forEach((m) => m.color.lerpColors(ledOff, ledOn, U.glow.value));
    lamps.forEach((m) => (m.emissiveIntensity = 3.2 * band(n, 0.3, 0.8)));
    floor4.forEach((m) => (m.emissiveIntensity = 0.1 * f));

    if (first) {
      renderer.shadowMap.needsUpdate = true;
      first = false;
    }
    if (composer) composer.render();
    else renderer.render(scene, camera);

    tmp.copy(f4).project(camera);
    return { focus: f, pin: { x: (tmp.x * 0.5 + 0.5) * W, y: (-tmp.y * 0.5 + 0.5) * H } };
  };

  // Compile every shader before the poster fades, so the first scroll never stutters.
  scene.environment = envs[0];
  for (const g of mirrors) g.m.envMap = envs[0];
  await renderer.compileAsync(scene, camera).catch(() => undefined);
  if (opts.cancelled()) {
    disposables.forEach((d) => d.dispose());
    return null;
  }

  return { render, resize, dispose: () => disposables.forEach((d) => d.dispose()) };
}
