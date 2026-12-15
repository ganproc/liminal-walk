import * as THREE from 'three';

export const MAX_LIGHTS = 10;

const VERT = /* glsl */ `
  uniform vec2 uSnapRes;

  varying vec2 vUv;
  varying float vW;
  varying vec3 vWorld;
  varying vec3 vNormal;
  varying float vDepth;

  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vec4 mv = viewMatrix * world;
    vec4 clip = projectionMatrix * mv;

    vWorld = world.xyz;
    vNormal = normalize(mat3(modelMatrix) * normal);
    vDepth = -mv.z;

    // Vertex snapping to the low-resolution grid: geometry wobbles as the
    // camera moves, which is most of what "PS1" looks like.
    if (clip.w > 0.0) {
      vec2 grid = uSnapRes * 0.5;
      clip.xy = floor((clip.xy / clip.w) * grid + 0.5) / grid * clip.w;
    }
    gl_Position = clip;

    // Affine texture mapping: interpolate uv*w and w separately, then divide
    // in the fragment shader. No perspective correction, so the floor swims.
    vUv = uv * clip.w;
    vW = clip.w;
  }
`;

const FRAG = /* glsl */ `
  precision mediump float;
  uniform sampler2D uMap;
  uniform vec3 uFogColor;
  uniform float uFogDensity;
  uniform float uEmissive;
  uniform float uTint;
  uniform vec3 uAmbient;
  uniform vec3 uLightPos[${MAX_LIGHTS}];
  uniform vec3 uLightColor[${MAX_LIGHTS}];
  uniform float uLightPower[${MAX_LIGHTS}];
  uniform float uLightRadius[${MAX_LIGHTS}];
  uniform int uLightCount;

  varying vec2 vUv;
  varying float vW;
  varying vec3 vWorld;
  varying vec3 vNormal;
  varying float vDepth;

  void main() {
    vec2 uv = vUv / max(vW, 0.0001);
    vec3 tex = texture2D(uMap, uv).rgb;
    vec3 color = tex * uTint;

    if (uEmissive < 0.5) {
      vec3 lit = uAmbient;
      for (int i = 0; i < ${MAX_LIGHTS}; i++) {
        if (i >= uLightCount) break;
        vec3 toLight = uLightPos[i] - vWorld;
        float dist = length(toLight);
        float atten = clamp(1.0 - dist / uLightRadius[i], 0.0, 1.0);
        atten *= atten;
        float ndl = clamp(dot(normalize(vNormal), normalize(toLight)), 0.0, 1.0);
        lit += uLightColor[i] * uLightPower[i] * atten * (0.18 + 0.82 * ndl);
      }
      color *= lit;
    } else {
      color *= vec3(1.6);
    }

    float fog = 1.0 - exp(-uFogDensity * uFogDensity * vDepth * vDepth);
    color = mix(color, uFogColor, clamp(fog, 0.0, 1.0));

    // Custom shaders get no automatic output encoding, so encode here: the
    // frame buffer holds display-ready values for the post pass.
    color = pow(max(color, vec3(0.0)), vec3(1.0 / 2.2));
    gl_FragColor = vec4(color, 1.0);
  }
`;

export interface LightState {
  positions: THREE.Vector3[];
  colors: THREE.Color[];
  powers: number[];
  radii: number[];
  count: number;
}

export function createLightState(): LightState {
  return {
    positions: Array.from({ length: MAX_LIGHTS }, () => new THREE.Vector3()),
    colors: Array.from({ length: MAX_LIGHTS }, () => new THREE.Color(0, 0, 0)),
    powers: new Array<number>(MAX_LIGHTS).fill(0),
    radii: new Array<number>(MAX_LIGHTS).fill(1),
    count: 0,
  };
}

export interface SurfaceOptions {
  map: THREE.Texture;
  emissive?: boolean;
  tint?: number;
  fogColor: THREE.Color;
  fogDensity: number;
  ambient: THREE.Color;
  lights: LightState;
  snap: THREE.Vector2;
}

export function createSurfaceMaterial(opts: SurfaceOptions): THREE.ShaderMaterial {
  const material = new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms: {
      uMap: { value: opts.map },
      uSnapRes: { value: opts.snap },
      uFogColor: { value: opts.fogColor },
      uFogDensity: { value: opts.fogDensity },
      uAmbient: { value: opts.ambient },
      uEmissive: { value: opts.emissive ? 1 : 0 },
      uTint: { value: opts.tint ?? 1 },
      uLightPos: { value: opts.lights.positions },
      uLightColor: { value: opts.lights.colors },
      uLightPower: { value: opts.lights.powers },
      uLightRadius: { value: opts.lights.radii },
      uLightCount: { value: 0 },
    },
    side: THREE.DoubleSide,
  });
  return material;
}

/** Pushes the shared light state into a material's uniforms. */
export function syncLights(material: THREE.ShaderMaterial, lights: LightState) {
  const u = material.uniforms;
  u.uLightPos.value = lights.positions;
  u.uLightColor.value = lights.colors;
  u.uLightPower.value = lights.powers;
  u.uLightRadius.value = lights.radii;
  u.uLightCount.value = lights.count;
}

const POST_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const POST_FRAG = /* glsl */ `
  precision mediump float;
  uniform sampler2D uFrame;
  uniform vec2 uResolution;
  uniform float uTime;
  uniform float uFade;
  varying vec2 vUv;

  float bayer2(vec2 a) {
    a = floor(a);
    return fract(a.x / 2.0 + a.y * a.y * 0.75);
  }

  float bayer4(vec2 a) {
    return bayer2(0.5 * a) * 0.25 + bayer2(a);
  }

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(41.7, 289.3))) * 43758.5453);
  }

  void main() {
    vec3 color = texture2D(uFrame, vUv).rgb;

    // 5-bit colour with an ordered dither, the way the hardware did it.
    ivec2 px = ivec2(floor(vUv * uResolution));
    float dither = (bayer4(vUv * uResolution) - 0.5) * 0.05;
    color = floor((color + dither) * 31.0 + 0.5) / 31.0;

    // Grain and a soft vignette keep the dark from looking flat.
    float grain = (hash(vec2(px) + floor(uTime * 24.0)) - 0.5) * 0.028;
    color += grain;

    vec2 q = vUv - 0.5;
    float vignette = 1.0 - dot(q, q) * 0.85;
    color *= clamp(vignette, 0.0, 1.0);

    color *= uFade;
    gl_FragColor = vec4(color, 1.0);
  }
`;

export interface PostPipeline {
  render: (fade: number, time: number) => void;
  resize: (width: number, height: number) => void;
  target: THREE.WebGLRenderTarget;
  snap: THREE.Vector2;
}

export function createPostPipeline(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
  baseHeight: number,
): PostPipeline {
  const target = new THREE.WebGLRenderTarget(320, 180, {
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    depthBuffer: true,
    stencilBuffer: false,
  });
  target.texture.colorSpace = THREE.SRGBColorSpace;

  const snap = new THREE.Vector2(320, 180);

  const postScene = new THREE.Scene();
  const postCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const postMaterial = new THREE.ShaderMaterial({
    vertexShader: POST_VERT,
    fragmentShader: POST_FRAG,
    uniforms: {
      uFrame: { value: target.texture },
      uResolution: { value: new THREE.Vector2(320, 180) },
      uTime: { value: 0 },
      uFade: { value: 0 },
    },
    depthTest: false,
    depthWrite: false,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), postMaterial);
  quad.frustumCulled = false;
  postScene.add(quad);

  const resize = (width: number, height: number) => {
    const h = Math.max(120, Math.min(baseHeight, Math.round(height)));
    const aspect = width / Math.max(height, 1);
    const w = Math.max(160, Math.round(h * aspect));
    target.setSize(w, h);
    snap.set(w, h);
    postMaterial.uniforms.uResolution.value.set(w, h);
  };

  const render = (fade: number, time: number) => {
    postMaterial.uniforms.uTime.value = time;
    postMaterial.uniforms.uFade.value = fade;
    renderer.setRenderTarget(target);
    renderer.clear();
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    renderer.clear();
    renderer.render(postScene, postCamera);
  };

  return { render, resize, target, snap };
}
