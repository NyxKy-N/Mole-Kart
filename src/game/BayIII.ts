import { marketClock } from './BayClock';
import { fleet, vessel } from './BayFleet';
import { disposeBayMesh } from './BayBuilder';
import { bayLamps } from './BayLamps';
import { BayMirror } from './BayMirror';
import { bayHeadlands } from './BayHeadlands';
import { bayNoise, cloudBelt, frond, leafyCluster, citrusCrown } from './BayNature';
import { bayBuildings } from './BayBuildings';
import * as T from 'three';

// Bake the silhouettes once in local XZ. Mirrored courses reuse the same projection.
// The only per-frame work on the road is a texture sample, even on mobile.
function harborShade() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 2048;
  const g = canvas.getContext('2d')!;
  g.setTransform(4, 0, 0, 4, 1024, 1024);
  g.lineCap = 'round';
  g.strokeStyle = g.fillStyle = '#fff';
  const line = (x: number, z: number, X: number, Z: number, width: number) => {
    g.beginPath();
    g.moveTo(x, z);
    g.lineTo(X, Z);
    g.lineWidth = width;
    g.stroke();
  };
  const palm = (x: number, z: number, h: number) => {
    const a = x + h * 0.82 + 1.3,
      b = z + h * 0.45;
    line(x, z, a, b, 0.85);
    for (let i = 0; i < 11; i++) {
      const d = i * 2.4;
      g.beginPath();
      g.ellipse(a + 2.7 * Math.cos(d), b + 2.7 * Math.sin(d), 3.7, 0.79, d, 0, Math.PI * 2);
      g.fill();
    }
  };
  for (const x of [94.2, 116.8]) line(x, 71, x + 6.6, 74.6, 2.1);
  g.beginPath();
  for (let i = 0; i <= 32; i++) {
    const a = Math.PI * (i / 32 - 0.5),
      h = 7.85 + 6.1 * Math.cos(a);
    g.lineTo(105.5 + 11.3 * Math.sin(a) + h * 0.82, 71 + h * 0.45);
  }
  g.lineWidth = 4;
  g.stroke();
  g.beginPath();
  g.ellipse(116.7, 77, 4.3, 2.7, 0.26, 0, Math.PI * 2);
  g.fill();
  const map = new T.CanvasTexture(canvas);
  map.flipY = false;
  return { map, line, palm };
}

// Apply the details before lighting, fog and output encoding.
const patterns = {
  pavement: `
    vec2 uvBay = vec2(p.x*mirrorBay,p.z)/512.+.5;
    diffuseColor.rgb *= mix(vec3(1.),vec3(.54,.65,.82),texture2D(shadeBay,uvBay).a);
  `,
  sand: `
    // Sand at sea level, then stratified ochre cliffs under the upper switchbacks.
    float cliff = smoothstep(1.05,3.8,p.y);
    float ridge = p.y*1.14+.24*sin(p.z*.55+p.x*.15)+.09*sin(p.x*1.85);
    float stratum = smoothstep(.05,.4,fract(ridge))*(.9+.08*cos(ridge*.8));
    vec3 rockBay = mix(vec3(.39,.17,.085),vec3(.78,.45,.21),.55*stratum+.38*grain);
    diffuseColor.rgb=mix(diffuseColor.rgb,rockBay,cliff);
    float tide = -.49+.066*sin(timeBay*1.6+p.z*.8+sin(p.x*.9))+.034*sin(p.x*3.+timeBay);
    float foam = 1.-smoothstep(.012,.062,abs(p.y-tide));
    diffuseColor.rgb=mix(vec3(.055,.61,.66),diffuseColor.rgb,smoothstep(tide-.08,tide+.19,p.y));
    diffuseColor.rgb+=foam*.56;
    float ripple = sin(p.z*17.+sin(p.x*3.+p.z)*1.8);
    diffuseColor.rgb *= vec3(1.05,.97,.86)*(.98+(.12*(grain-.5)+.045*ripple)*nearBay);
  `,
  foliage: `
    vec2 lawn=p.xz*vec2(mirrorBay,1.);
    float grassPattern=texture2D(bayNoise,lawn*.15).r;
    diffuseColor.rgb*=mix(vec3(.4,.65,.65),vec3(1.24,1.11,.75),grassPattern);
    diffuseColor.rgb*=mix(vec3(1.),vec3(.38,.57,.65),texture2D(shadeBay,lawn/512.+.5).a);
  `,
  sea: `
    vec2 pSea=p.xz*vec2(mirrorBay,1.);
    vec2 drift=timeBay*vec2(.017,-.011);
    vec3 swell=texture2D(bayNoise,pSea*.034+drift).rgb-.5;
    vec2 flow=pSea*.102+swell.xy*.27;
    vec3 crossWave=texture2D(bayNoise,flow.yx*vec2(1.09,.77)-drift*1.35).rgb;
    float v=max(0.,normalize(cameraPosition-p).y);
    float edge=pow(1.-v,3.);
    vec3 sea=mix(vec3(.009,.55,.57),vec3(.008,.144,.45),smoothstep(8.,96.,distBay+swell.r*18.));
    float wave=swell.x*.64+swell.g*.58+crossWave.b*.29;
    float caustic=1.-smoothstep(.013,.066,abs(wave-.16));
    sea=mix(sea,vec3(.092,.59,.78),edge*.45+wave*.32);
    sea+=vec3(.085,.14,.12)*caustic*(1.-smoothstep(10.,49.,distBay));
    float glow=smoothstep(.71,.875,crossWave.y+.65*swell.r);
    sea+=vec3(.88,1.,1.)*(glow*.72+.18*smoothstep(.62,.85,crossWave.b))*(1.-smoothstep(38.,124.,distBay));
    vec3 eyeBay=normalize(cameraPosition-p);
    float sunlight=max(0.,dot(reflect(-eyeBay,normalize(vec3(swell.r*.23,1.,swell.g*.2))),normalize(vec3(.32,.43,-.86))));
    if(harborReady>.5){
      vec4 clip=harborProjection*vec4(p,1.);
      vec2 tex=.5+.5*clip.xy/max(.001,clip.w);
      float chop=sin(pSea.x*2.7+swell.g*11.+timeBay*1.7)+cos(pSea.y*4.+crossWave.b*6.);
      vec2 warp=vec2(.006*chop+.032*swell.x,.014*swell.y+.011*(crossWave.b-.5));
      vec3 mirrorColor=texture2D(harborMap,clamp(tex+warp,vec2(.002),vec2(.998))).rgb;
      float fresnel=.14+.46*edge;
      sea=mix(sea,mirrorColor*vec3(.87,.971,1.)+vec3(.0,.032,.066),fresnel);
    }
    sea+=vec3(1.,.85,.56)*(.21*pow(sunlight,19.)+.67*pow(sunlight,72.)*(.25+glow));
    // Broad, distorted silhouettes below the five anchored boats.
    for(int i=0;i<5;i++){
      vec3 center=moorings[i];
      vec2 uvBoat=(pSea-center.xy)/center.z+swell.xy*3.;
      float shade=1.-smoothstep(.23,1.,length(uvBoat*vec2(.15,.21)));
      sea*=1.-.39*shade;
      sea+=vec3(.21,.5,.5)*(1.-smoothstep(.01,.08,abs(length(uvBoat*vec2(.12,.17))-.93)))*crossWave.r;
    }
    diffuseColor.rgb=sea;
    diffuseColor.a=1.;
  `,
};

export class BayIII {
  private readonly reflection: BayMirror;
  private clock = { value: 0 };
  private undo: Array<() => void> = [];
  private readonly shade = harborShade();
  private readonly noise = bayNoise();
  private readonly clouds = cloudBelt();
  private materialUndo: Array<() => void> = [];

  constructor(
    scene: T.Scene,
    private track: T.Object3D,
    private mirrored: boolean,
    reflectionWidth: () => number,
  ) {
    this.reflection = new BayMirror(track, reflectionWidth);
    this.bindMaterials();
    this.decorate(scene, track);
  }

  // Ultra swaps road materials. Keep the harbor instances, atlas and motion clock alive.
  releaseMaterials() {
    for (const restore of this.materialUndo) restore();
    this.materialUndo.length = 0;
  }

  bindMaterials() {
    const { shade, track, mirrored } = this;
    const installed = new Set<T.Material>();
    const apply = (m: T.Material, kind: keyof typeof patterns) => {
      if (installed.has(m) || m instanceof T.ShaderMaterial) return;
      installed.add(m);
      const old = m.onBeforeCompile,
        key = m.customProgramCacheKey;
      const originalKey = key.call(m);
      m.customProgramCacheKey = () => originalKey + '-bay3-' + kind;
      m.onBeforeCompile = (s, r) => {
        old.call(m, s, r);
        s.uniforms.timeBay = this.clock;
        if (kind === 'sea') Object.assign(s.uniforms, this.reflection.uniforms);
        if (kind === 'sea') s.uniforms.moorings = { value: fleet.map(([x, z, r]) => new T.Vector3(x, z, r)) };
        s.uniforms.bayNoise = { value: this.noise };
        s.uniforms.shadeBay = { value: shade.map };
        s.uniforms.mirrorBay = { value: mirrored ? -1 : 1 };
        s.vertexShader =
          'varying vec3 bayWorld;\n' +
          s.vertexShader.replace(
            '#include <project_vertex>',
            `
          #include <project_vertex>
          bayWorld = (modelMatrix*vec4(transformed,1.)).xyz;
        `,
          );
        s.fragmentShader =
          `varying vec3 bayWorld;
          uniform float timeBay;
          uniform sampler2D shadeBay;
          uniform float mirrorBay;
          uniform sampler2D bayNoise;
          uniform vec3 moorings[5];
          uniform sampler2D harborMap;
          uniform mat4 harborProjection;
          uniform float harborReady;
          float hashBay(vec2 a){vec3 b=fract(a.xyx*.1031); b+=dot(b,b.yzx+33.33);return fract((b.x+b.y)*b.z);}
        ` +
          s.fragmentShader.replace(
            '#include <map_fragment>',
            `
          #include <map_fragment>
          {
            vec3 p=bayWorld;
            float distBay=distance(cameraPosition,p);
            float nearBay=1.-smoothstep(15.,70.,distBay);
            float grain=mix(hashBay(floor(p.xz*35.+p.y*37.)),.5,smoothstep(3.,16.,distBay));
            ${patterns[kind]}
          }
        `,
          );
      };
      m.needsUpdate = true;
      this.materialUndo.push(() => {
        m.onBeforeCompile = old;
        m.customProgramCacheKey = key;
        m.needsUpdate = true;
      });
    };
    const calibrated = new Set<T.MeshStandardMaterial>();
    track.traverse((o) => {
      if (!(o instanceof T.Mesh)) return;
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
        const n = m.name;
        // The procedural atlas is already sunlit. Preserve its seams under Ultra's direct + sky light.
        if (m instanceof T.MeshStandardMaterial && /^(bay-|port-)/.test(n) && !calibrated.has(m)) {
          calibrated.add(m);
          const base = m.color.clone();
          m.color.multiplyScalar(0.4);
          this.materialUndo.push(() => m.color.copy(base));
        }
        if (/^port-sand/.test(n)) apply(m, 'sand');
        else if (/^bay-(cobble|plank|masonry|curb)|^finish-checker/.test(n)) apply(m, 'pavement');
        else if (n === 'bay-water') apply(m, 'sea');
        else if (o.name === 'bay-inland' || /tree_mov|port-grass/.test(n)) apply(m, 'foliage');
      }
    });
  }
  private motions: Array<(t: number) => void> = [];
  private decorate(scene: T.Scene, track: T.Object3D) {
    const { shade, mirrored } = this;
    const world = new T.Group();
    world.name = 'Bay III · harbor';
    world.scale.x = mirrored ? -1 : 1;
    scene.add(world);
    // A separate near-sky shell gives the cloud banks parallax over the headlands.
    const cloudMesh = new T.Mesh(
      new T.CylinderGeometry(414, 414, 260, 96, 1, true),
      new T.MeshBasicMaterial({
        map: this.clouds,
        side: T.DoubleSide,
        transparent: true,
        depthWrite: false,
        fog: false,
        opacity: 0.94,
      }),
    );
    cloudMesh.name = 'Bay cumulus';
    cloudMesh.position.y = 132;
    cloudMesh.renderOrder = -2;
    world.add(cloudMesh);
    this.reflection.include(cloudMesh);
    this.motions.push((t) => {
      cloudMesh.rotation.y = 0.27 + t * 0.004;
    });
    this.undo.push(() => {
      cloudMesh.geometry.dispose();
      cloudMesh.material.dispose();
    });
    const cube = new T.BoxGeometry(),
      ball = new T.SphereGeometry(0.5, 12, 8);
    const roof = new T.ConeGeometry(0.72, 1, 4);
    const leaf = frond(),
      crown = citrusCrown(),
      shrub = leafyCluster(),
      tuft = leafyCluster(true);
    const petal = new T.IcosahedronGeometry(0.5, 0);

    const rock = new T.DodecahedronGeometry(0.54, 0);
    const mast = new T.CylinderGeometry(0.5, 0.5, 1, 10);
    const sail = new T.BufferGeometry();
    sail.setAttribute('position', new T.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0.04, 1, 0], 3));
    sail.computeVertexNormals();
    const skins = new Map<T.BufferGeometry, T.MeshBasicMaterial>();
    const paint = new T.MeshBasicMaterial({ side: T.DoubleSide });
    paint.onBeforeCompile = (s) => {
      s.vertexShader =
        'varying float sunBay;\n' +
        s.vertexShader.replace(
          '#include <begin_vertex>',
          `
        #include <begin_vertex>
        vec3 nBay=normalize(mat3(modelMatrix)*mat3(instanceMatrix)*(normal/max(vec3(.0001),vec3(
            dot(instanceMatrix[0].xyz,instanceMatrix[0].xyz),dot(instanceMatrix[1].xyz,instanceMatrix[1].xyz),
            dot(instanceMatrix[2].xyz,instanceMatrix[2].xyz)))));
        sunBay=.56+.47*max(0.,dot(nBay,normalize(vec3(.48,.81,.39))))+.11*nBay.y;
      `,
        );
      s.fragmentShader =
        'varying float sunBay;\n' +
        s.fragmentShader.replace(
          '#include <color_fragment>',
          `
        #include <color_fragment>
        diffuseColor.rgb*=vec3(1.,.98,.96)*sunBay+vec3(.01,.025,.06);
      `,
        );
    };
    for (const shape of [leaf, shrub, tuft, crown]) {
      const m = new T.MeshBasicMaterial({ side: T.DoubleSide, vertexColors: true });
      skins.set(shape, m);
    }
    // Batch the static pieces by shape. Each moving boat has its own local frame.
    function kit(parent: T.Group) {
      const batches = new Map<T.BufferGeometry, Array<[T.Matrix4, T.Color]>>();
      const part = (
        g: T.BufferGeometry,
        c: number,
        x: number,
        y: number,
        z: number,
        w: number,
        h: number,
        d: number,
        rz = 0,
        ry = 0,
      ) => {
        const matrix = new T.Matrix4().compose(
          new T.Vector3(x, y, z),
          new T.Quaternion().setFromEuler(new T.Euler(0, ry, rz)),
          new T.Vector3(w, h, d),
        );
        if (!batches.has(g)) batches.set(g, []);
        batches.get(g)!.push([matrix, new T.Color(c)]);
      };
      return {
        part,
        finish() {
          batches.forEach((items, g) => {
            const mesh = new T.InstancedMesh(g, skins.get(g) ?? paint, items.length);
            items.forEach(([m, c], i) => {
              mesh.setMatrixAt(i, m);
              mesh.setColorAt(i, c);
            });
            parent.add(mesh);
          });
        },
      };
    }
    const { part, finish } = kit(world);
    const building = bayBuildings(part, cube, roof, mast, ball, skins);
    skins.forEach((mat, g) => {
      if (!mat.vertexColors) {
        mat.onBeforeCompile = paint.onBeforeCompile;
        return;
      }
      mat.onBeforeCompile = (shader, r) => {
        paint.onBeforeCompile(shader, r);
        shader.uniforms.windTime = this.clock;
        shader.vertexShader =
          'uniform float windTime;\n' +
          shader.vertexShader.replace(
            '#include <begin_vertex>',
            `
          #include <begin_vertex>
          float gust=sin(1.7*windTime+instanceMatrix[3].x*.58+instanceMatrix[3].z*.18);
          ${g === leaf ? 'transformed.y+=gust*.009*position.x*position.x;' : 'transformed.x+=gust*.093*max(0.,position.y);'}
        `,
          );
      };
      mat.customProgramCacheKey = () => (g === leaf ? 'bay-frond' : 'bay-bush');
    });
    const ivory = 0xffefbf,
      blue = 0x245483,
      gold = 0xffbb39,
      red = 0xe44c37;
    // The harbor gate is built in track coordinates. Its footings stand outside the rails.
    const archBlue = 0x196497,
      rim = 0xffc248;
    for (const sign of [-1, 1]) {
      const x = 105.5 + sign * 11.3;
      part(mast, archBlue, x, 3.8, 71, 2.2, 9.4, 2.2);
      part(mast, 0x114061, x, 0.67, 71, 3.2, 2.35, 3.2);
      for (const y of [1.8, 2.2, 7.65, 8.35]) part(mast, rim, x, y, 71, 2.66, 0.25, 2.66);
      part(mast, ivory, x, 5, 71, 2.29, 3.4, 2.29);
      part(mast, archBlue, x, 10.5, 71, 0.16, 5.3, 0.16);
      part(ball, gold, x, 13.2, 71, 0.57, 0.57, 0.57);
      part(sail, red, x, 12.95, 71, sign * 2.9, -1.62, 1);
    }
    const arch = (t: number) => new T.Vector3(105.5 + 11.3 * Math.sin(t), 8.35 + 6.1 * Math.cos(t), 71);
    for (let i = 0; i < 32; i++) {
      const a = arch(Math.PI * (i / 32 - 0.5)),
        b = arch(Math.PI * ((i + 1) / 32 - 0.5));
      const p = a.clone().lerp(b, 0.5),
        r = Math.atan2(b.y - a.y, b.x - a.x),
        w = a.distanceTo(b);
      part(cube, i % 2 ? archBlue : 0x1979aa, p.x, p.y, p.z, w + 0.12, 2.04, 3.78, r);
      for (const s of [-1, 1]) {
        part(cube, rim, p.x - 0.87 * s * Math.sin(r), p.y + 0.87 * s * Math.cos(r), p.z, w + 0.22, 0.24, 4.04, r);
        part(ball, 0xffefa8, p.x, p.y, p.z + s * 1.93, 0.36, 0.36, 0.25);
      }
    }
    part(mast, 0x9c461a, 105.5, 14, 71, 4, 3.5, 4);
    // Masts, lanterns and timber supports follow the same sampled edges as the guardrails.
    const posts = track.userData.bayPosts as T.Vector3[];
    const lights = bayLamps(posts);
    world.add(lights.lamps);
    this.undo.push(lights.dispose);
    posts.forEach(({ x, y, z }, i) => {
      const pier = x < -147 && z > 62 && z < 169;
      const len = pier ? y + 3 : 1.35;
      part(mast, pier ? 0x834724 : blue, x, y + 1.12 - len / 2, z, 0.33, len, 0.33);
      part(mast, ivory, x, y + 0.92, z, 0.36, 0.18, 0.36);
      part(ball, gold, x, y + 1.1, z, 0.39, 0.19, 0.39);
      shade.line(x, z, x + 0.84, z + 0.48, 0.32);
      if (i % 9 !== 1 || Math.hypot(x - 116, z - 71) < 3) return;
      shade.line(x, z, x + 3.99, z + 2.19, 0.25);
      shade.line(x + 3.5, z + 1.94, x + 4, z + 2.2, 0.69);
      lights.add(x, y, z);
    });
    let rng = 997;
    const random = () => (rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0) / 4294967296;
    // Waterfront landmarks: a striped light, a brass lantern and terraced rocky bases.
    const towers = new T.Group();
    world.add(towers);
    const harborKit = kit(towers);
    function beacon(x: number, z: number, scale: number) {
      const { part } = harborKit;
      const size = scale;
      for (let k = 0; k < 8; k++) {
        const angle = (k * Math.PI) / 4;
        part(
          rock,
          k % 2 ? 0xb49071 : 0xe1b587,
          x + Math.sin(angle) * 5 * size,
          -1,
          z + Math.cos(angle) * 5 * size,
          9 * size,
          (7 + 0.86 * Math.sin(k * 12.7)) * size,
          9 * size,
          0.28 * Math.cos(k),
          k,
        );
      }
      part(ball, 0x90be45, x, 1.77 * size, z, 15.2 * size, 4 * size, 15.2 * size);
      for (let k = 0; k < 7; k++) {
        const w = (6.3 - k * 0.36) * size;
        part(mast, k % 2 ? 0xf35332 : ivory, x, (4.2 + k * 3.1) * size, z, w, 3.16 * size, w);
        if (k % 2 === 0)
          part(ball, blue, x, (4.2 + k * 3.1) * size, z + w * 0.49, 1.1 * size, 1.7 * size, 0.44 * size);
      }
      for (const y of [24, 27.75]) part(mast, blue, x, y * size, z, 6 * size, 0.62 * size, 6 * size);
      part(mast, 0xffd75a, x, 26 * size, z, 3.9 * size, 3.72 * size, 3.9 * size);
      for (let j = 0; j < 8; j++) {
        part(
          mast,
          blue,
          x + Math.sin(j * 0.785) * 2.1 * size,
          26 * size,
          z + Math.cos(j * 0.785) * 2.1 * size,
          0.23 * size,
          4 * size,
          0.23 * size,
        );
      }
      part(roof, red, x, 29.3 * size, z, 7 * size, 3.1 * size, 7 * size, 0, 0.785);
      part(mast, blue, x, 32 * size, z, 0.15 * size, 4.1 * size, 0.15 * size);
      part(sail, gold, x, 34 * size, z, 4 * size, -1.8 * size, 1);
    }
    beacon(145, -64, 1.12);
    beacon(-204, 151, 0.91);
    beacon(-38, 238, 0.78);
    harborKit.finish();
    this.reflection.include(towers);
    // The inner quay follows the elevated part of the course. Use the nearest road
    // section to reject lots near the hairpin and the shortcut.
    // Break the skyline with a low surf hut and a gap in front of the hotel.
    const promenade = [
      [68, 9, 6],
      [73, 33, 7],
      [61, 56, 3],
      [72, 81, 2],
    ];
    const lots = [...promenade];
    const route = track.userData.bayRoute as T.Vector3[];
    function placeLot(x: number, z: number, base: number) {
      if (route.some((p) => (x - p.x) ** 2 + (z - p.z) ** 2 < 23 ** 2)) return;
      if (lots.some(([a, b]) => (x - a) ** 2 + (z - b) ** 2 < 26 ** 2)) return;
      lots.push([x, z, base]);
      part(ball, 0x739f55, x, base - 3, z, 31, 6.8, 31);
      const style = [0, 4, 5, 1, 7, 2, 6, 5, 4, 0, 2, 1][(lots.length - 6) % 12];
      const h = building(x, z, base, style);
      shade.line(x, z, x + h * 0.82, z + h * 0.45, 12);
    }
    // The market clock is visible in both directions. Reserve its footprint
    // before distributing smaller lots around it.
    const clockX = -32,
      clockZ = -68;
    lots.push([clockX, clockZ, 0]);
    const market = marketClock(mirrored);
    market.tower.position.set(clockX, 0, clockZ);
    world.add(market.tower);
    shade.line(clockX, clockZ, clockX + 19, clockZ + 10, 11);
    this.motions.push(market.update);
    this.undo.push(market.dispose);
    for (let i = 5; i < 64; i++) {
      const a = route[i],
        b = route[i + 1],
        dir = b.clone().sub(a).normalize();
      // Open views through the switchbacks and past the shortcut.
      if ((i >= 41 && i <= 52) || i === 9 || i === 24 || i === 36 || i === 59) continue;
      const dist = [28, 38, 31, 45, 28][i % 5];
      placeLot(a.x + dir.z * dist, a.z - dir.x * dist, Math.max(0.2, a.y - 1));
    }
    promenade.forEach(([x, z, style]) => {
      const h = building(x, z, 0.2, style, true);
      shade.line(x, z, x + h * 0.82, z + h * 0.45, 11);
    });
    const hills = bayHeadlands(lots, route);
    world.add(hills.grove);
    this.reflection.include(hills.grove);
    this.motions.push(hills.update);
    this.undo.push(hills.dispose);
    // Wood and canvas parasols at the garden tables between shops.
    for (const [x, z] of [
      [78, 20],
      [78, 48],
      [80, 62],
      [76, 68],
      [79, 96],
    ]) {
      part(mast, 0xecc78a, x, 0.01, z, 7, 0.55, 7);
      part(mast, 0x93492b, x, 2.42, z, 0.17, 4.7, 0.17);
      part(mast, ivory, x, 1.47, z, 2.3, 0.22, 2.3);
      for (let j = 0; j < 4; j++) {
        const a = j * 1.57 + 0.22,
          u = x + Math.sin(a) * 1.72,
          b = z + Math.cos(a) * 1.72;
        part(mast, 0x915126, u, 0.66, b, 0.33, 0.92, 0.33);
        part(mast, 0x13a5a9, u, 1, b, 0.93, 0.29, 0.93);
      }
      const color = z % 4 ? 0x1bbac8 : 0xff6147;
      part(ball, color, x, 4.22, z, 5.98, 1.68, 5.98);
      part(mast, ivory, x, 4.12, z, 6.24, 0.23, 6.24);
      part(ball, gold, x, 5.1, z, 0.35, 0.37, 0.35);
      shade.line(x, z, x + 3.46, z + 1.92, 4.1);
    }
    // A brass bezel and chasing bulbs on both sides of the arch.
    for (const z of [68.94, 73.06]) {
      part(ball, 0x96411f, 105.5, 14.04, z, 7.48, 7.48, 0.65);
      part(ball, gold, 105.5, 14.04, z, 6.65, 6.65, 0.88);
      for (const side of [-1, 1]) {
        part(cube, ivory, 105.5 + side * 1.35, 14, z, 0.68, 3.8, 1.05);
        part(cube, ivory, 105.5 + side * 0.65, 14.72, z, 0.72, 2.4, 1.05, -side * 0.56);
      }
      for (let j = 0; j < 24; j++) {
        const angle = (j * Math.PI) / 12;
        part(
          ball,
          j % 2 ? gold : ivory,
          105.5 + 3.46 * Math.cos(angle),
          14.04 + 3.46 * Math.sin(angle),
          z,
          0.34,
          0.34,
          0.76,
        );
      }
    }
    // Signal pennants, safely above the driving line.
    for (let j = 0; j < 24; j++) {
      const x = 93.4 + j * 0.96,
        u = (j + 0.5) / 24,
        y = 9.9 - 2.8 * 4 * u * (1 - u);
      part(cube, 0x633f3c, x + 0.47, y, 71, 0.99, 0.065, 0.08, (2 * u - 1) * 0.47);
      const flag = [red, ivory, 0x28c5be, gold][j % 4];
      part(sail, flag, x + 0.04, y, 71, 0.84, -1.13, 1, 0.33);
    }
    // Ground the planting beds on visual grass only, never on a road collider.
    const lawn: T.Mesh[] = [];
    track.traverse((o) => {
      if (o instanceof T.Mesh && /^port-(grass|hill)/.test(o.material.name)) lawn.push(o);
    });
    const ray = new T.Raycaster();
    const plants: [number, number, boolean][] = [];
    for (let i = 0; i < 120; i++) plants.push([87.8 + 3.45 * Math.sin(i * 9.76), 12 + i * 0.91, i % 20 === 0]);
    for (let k = 4; k < 64; k++) {
      if (k >= 40 && k <= 53) continue;
      const a = route[k],
        d = route[k + 1].clone().sub(a).normalize();
      for (let j = 0; j < 7; j++) {
        const w = 14.1 + 1.2 * Math.sin(j + k);
        const x = a.x + d.z * w + d.x * j * 1.96,
          z = a.z - d.x * w + d.z * j * 1.96;
        if (route.some((p) => (p.x - x) ** 2 + (p.z - z) ** 2 < 12.5 ** 2)) continue;
        plants.push([x, z, j === 0 && k % 2 === 0]);
      }
    }
    for (const [i, [x, z, tree]] of plants.entries()) {
      ray.set(new T.Vector3(mirrored ? -x : x, 45, z), new T.Vector3(0, -1, 0));
      const hit = ray.intersectObjects(lawn, false)[0];
      if (!hit) continue;
      const y = hit.point.y;
      const size = 1.46 + random() * 1.25;
      shade.line(x - 0.32, z, x + 0.52, z + 0.3, size * 0.82);
      const bushColor = [0x44913c, 0x82bd30, 0x52a939, 0x2d9455][i % 4];
      part(ball, bushColor, x, y + 0.08, z, size * 0.88, size * 0.62, size * 0.83);
      part(shrub, bushColor, x, y + 0.12, z, size, size * 0.94, size, 0, i);
      for (let j = 0; j < 4; j++) {
        const a = i * 2.7 + j * 1.62,
          dx = Math.sin(a),
          dz = Math.cos(a);
        part(
          tuft,
          j % 2 ? 0xa9d832 : 0x58ab31,
          x + dx * size * 0.48,
          y + 0.08,
          z + dz * size * 0.48,
          1.05,
          1.6 + random() * 2,
          1.05,
          0,
          a,
        );
        if ((i + j) % 3 === 0) continue;
        const u = x + 0.29 * size * dx,
          b = z + 0.29 * size * dz,
          v = y + size * 0.43 + 0.12;
        const hue = [0xff5b47, 0xffd12c, 0xfffefa, 0xf5689b][i % 4];
        for (let l = 0; l < 5; l++) {
          const a2 = l * 1.257;
          part(
            petal,
            hue,
            u + 0.164 * Math.cos(a2),
            v + 0.124 * Math.sin(a2),
            b + 0.092 * Math.sin(a2),
            0.24,
            0.23,
            0.17,
            a2,
          );
        }
        part(petal, 0xffae19, u, v, b, 0.25, 0.25, 0.25);
      }
      if (!tree) continue;
      const height = 8.9 + 2.35 * Math.sin(i + 0.8);
      if (i % 7 === 1 || i === 40 || i === 100) {
        const scale = 0.94 + 0.15 * Math.sin(i * 0.27);
        shade.line(x, z, x + 3.6, z + 1.96, 0.81);
        shade.line(x + 3.1, z + 1.9, x + 5.8, z + 3.2, 5.7 * scale);
        part(mast, 0x8e4829, x - 0.14, y + 1.43, z, 0.86, 3.2, 0.84, 0.12);
        part(mast, 0xa65f30, x + 0.06, y + 3.2, z, 0.63, 2.25, 0.62, -0.43);
        for (let j = 0; j < 5; j++) {
          const a = j * 1.257 + i,
            dx = Math.cos(a),
            dz = -Math.sin(a);
          part(mast, 0x99512e, x - 0.14 + dx * 0.83, y + 2.9, z + dz * 0.83, 0.39, 2.6, 0.39, -0.91, a);
          part(mast, 0x804224, x + dx * 0.46, y + 0.29, z + dz * 0.46, 0.36, 1.4, 0.35, 0.98, a);
        }
        for (let j = 0; j < 12; j++) {
          const a = j * 2.4 + i,
            dx = Math.cos(a),
            dz = -Math.sin(a);
          const radius = j === 11 ? 0 : j < 6 ? 2 : 1.32;
          const u = x + dx * radius * scale,
            b = z + dz * radius * scale,
            v = y + (j < 6 ? 4.1 : j === 11 ? 6.63 : 5.54) * scale + 0.37 * Math.sin(j * 3.71);
          const r = (1.61 + 0.22 * Math.cos(i + j)) * scale;
          part(
            crown,
            [0x45af50, 0x78bf36, 0x269957, 0x65b32c][j % 4],
            u,
            v,
            b,
            r * 2,
            r * 1.68,
            r * 1.92,
            0.1 * Math.cos(j),
            a,
          );
          for (let k = 0; k < 8; k++) {
            const t = a + k * 0.785,
              ox = Math.cos(t),
              oz = -Math.sin(t);
            const l = 0.81 + 0.09 * Math.sin(j + k);
            part(
              ball,
              k % 2 ? 0x8cc738 : 0x55b23c,
              u + ox * r * l,
              v + r * 0.42,
              b + oz * r * l,
              0.75,
              0.22,
              0.46,
              -0.39,
              t,
            );
          }
          if (j === 11) continue;
          for (let k = 0; k < 2; k++) {
            const t = a + (k ? 0.36 : -0.26);
            const X = u + Math.cos(t) * r * 0.96,
              Z = b - Math.sin(t) * r * 0.96,
              Y = v - (k ? 0.02 : 0.32) * r;
            part(ball, k ? 0xffb317 : 0xff8312, X, Y, Z, 0.56, 0.58, 0.56);
            part(ball, 0x77b913, X + dx * 0.12, Y + 0.31, Z + dz * 0.12, 0.51, 0.12, 0.27, 0.54, a);
          }
        }
        continue;
      }
      shade.palm(x, z, height);
      for (let j = 0; j < 19; j++) {
        const t = j / 19,
          w = 1.08 - 0.51 * t + 0.52 * Math.pow(1 - t, 8);
        const u = x + 1.3 * t * t;
        part(mast, 0xb5733c, u, y + height * (t + 0.026), z, w, height / 17.7, w, -0.25 * t);
        part(mast, 0x815028, u, y + height * (t + 0.047), z, w + 0.067, 0.11, w + 0.067, -0.25 * t);
      }
      for (let j = 0; j < 15; j++) {
        const a = j * 2.4 + i * 0.69;
        part(
          leaf,
          [0x39b946, 0x85cb2b, 0x188c48][j % 3],
          x + 1.28,
          y + height - 0.18,
          z,
          0.73 + 0.23 * random(),
          0.95,
          1.08,
          0.41 * Math.sin(j) + 0.14,
          a,
        );
      }
      for (let k = 0; k < 4; k++)
        part(
          ball,
          0x88431c,
          x + 1.26 + Math.cos(k * 1.57) * 0.57,
          y + height - 0.71,
          z + 0.58 * Math.sin(k * 1.57),
          0.88,
          1.13,
          0.91,
        );
    }
    finish();
    for (const [x, z, size, kind, color, yaw] of fleet) {
      const boat = vessel(kind, color);
      boat.scale.setScalar(size);
      boat.rotation.y = yaw;
      world.add(boat);
      this.undo.push(() => disposeBayMesh(boat));
      this.reflection.include(boat);
      this.motions.push((t) => {
        boat.position.set(x + Math.sin(z + t * 0.17) * 1.5, -0.51 + Math.sin(t * 1.3 + x) * 0.21, z);
        boat.rotation.x = 0.023 * Math.cos(x + t * 0.81);
        boat.rotation.z = 0.028 * Math.sin(z + t * 1.1);
      });
    }
    const flock = new T.InstancedMesh(ball, paint, 18);
    world.add(flock);
    const wing = new T.Object3D();
    this.motions.push((t) => {
      for (let i = 0; i < 9; i++) {
        const a = t * 0.087 + i * 0.62;
        for (let j = 0; j < 2; j++) {
          const sign = j ? 1 : -1;
          wing.position.set(
            157 + Math.sin(a) * 30 + sign * 0.68,
            12 + i * 1.35 + Math.sin(a * 4),
            25 + Math.cos(a) * 57,
          );
          wing.rotation.z = sign * (0.28 + Math.sin(t * 4 + i) * 0.37);
          wing.scale.set(1.65, 0.21, 0.56);
          wing.updateMatrix();
          flock.setMatrixAt(i * 2 + j, wing.matrix);
        }
      }
      flock.instanceMatrix.needsUpdate = true;
    });
    flock.frustumCulled = false;
    this.update(0);
    this.undo.push(() => {
      world.removeFromParent();
      world.traverse((o) => {
        if (o instanceof T.InstancedMesh) o.dispose();
      });
      for (const g of [cube, ball, roof, mast, sail, petal, rock]) g.dispose();
      skins.forEach((mat, geo) => {
        geo.dispose();
        mat.map?.dispose();
        mat.dispose();
      });
      paint.dispose();
      this.motions.length = 0;
    });
  }
  update(dt: number) {
    this.clock.value += dt;
    for (const move of this.motions) move(this.clock.value);
  }
  dispose() {
    this.releaseMaterials();
    this.reflection.dispose();
    this.shade.map.dispose();
    this.clouds.dispose();
    this.noise.dispose();
    for (const f of this.undo) f();
    this.undo.length = 0;
  }
}
