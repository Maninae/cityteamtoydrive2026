// Ground: a textured floor plane around the pile that fades into the renderer's clear colour, so the splats stand
// on a floor instead of in a void. Optional (scene.json `ground`); never a reason for the viewer to fail.
// - Depth: opaque, drawn first (GROUND.RENDER_ORDER), depthTest on, depthWrite OFF. Panels (opaque, depth-writing)
//   and Spark's splats (one transparent mesh, after the opaque pass) therefore always draw over it, and the splats'
//   faded floor skirt blends onto it. It is never pickable: taps raycast only splats and panels.
// - Fade and contact shadow come from a baked footprint-distance field (ground_loading.js), one texture read per
//   pixel. The colour reaches the clear colour exactly at fade end, well inside the plane's edge, so no edge or
//   horizon shows at any camera pose; floor seen at a grazing angle also fades (GROUND.GRAZING_FADE_SINE). The
//   clear colour is read from the renderer every frame, so the two agree.
// - Context loss: three rebuilds its clear colour as black on a restore; viewer_core puts RENDER.CLEAR_COLOR back.
// - Colour: the texture is sRGB, the maths is in linear light, and the output goes through three's output encode
//   (the same path as panels and the clear colour); `gain` multiplies in linear light.
// - Anti-tiling: a second, rotated and rescaled sample of the same texture is mixed in, with its deviation from the
//   texture's mean scaled by 1/sqrt(2) so the grain keeps its contrast while the two periods hide each other.
// - Context loss: nothing to do here; three re-uploads the decoded image, the field's bytes and the geometry.
// - Loaded after the first tier is drawn (like panels), not awaited: the texture never competes with the first tier.
import * as THREE from "three";
import { GROUND } from "./constants.js";
import { bakeDistanceField, checkGroundEntry, groundRectangle } from "./ground_loading.js";

const VERTEX_SHADER = /* glsl */ `
varying vec2 vFloorXZ;
varying vec3 vFloorPosition;
void main() {
  vFloorXZ = position.xz;
  vFloorPosition = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const FRAGMENT_SHADER = /* glsl */ `
uniform sampler2D groundMap;
uniform sampler2D distanceField;
uniform vec4 fieldRectangle;   // minX, minZ, sizeX, sizeZ (metres)
uniform vec2 fieldRange;       // the distances bytes 0 and 255 stand for (metres)
uniform float metresPerTile;
uniform mat2 secondSampleTransform;
uniform vec3 gain;
uniform vec3 clearColour;      // linear, read from the renderer each frame
uniform vec2 fade;             // start, end (metres outside the footprint)
uniform vec2 contactShadow;    // width (metres), strength (0..1)
uniform vec2 grazingFade;      // sine of the view ray's elevation where the floor is gone, and fully shown
uniform float presence;        // 1 normally; falls to 0 while a registered photo covers the view (its black mask must not sit on floor)
varying vec2 vFloorXZ;
varying vec3 vFloorPosition;
void main() {
  vec2 tileUv = vFloorXZ / metresPerTile;
  vec3 firstSample = texture2D(groundMap, tileUv).rgb;
  vec3 secondSample = texture2D(groundMap, secondSampleTransform * tileUv).rgb;
  vec3 textureMean = textureLod(groundMap, vec2(0.5), 16.0).rgb;  // the 1x1 mip level: the texture's average
  vec3 floorColour = textureMean + (firstSample + secondSample - 2.0 * textureMean) * 0.70710678;
  float encoded = texture2D(distanceField, (vFloorXZ - fieldRectangle.xy) / fieldRectangle.zw).r;
  float distanceOut = mix(fieldRange.x, fieldRange.y, encoded);
  float shade = 1.0 - contactShadow.y * (1.0 - smoothstep(0.0, contactShadow.x, max(distanceOut, 0.0)));
  float visible = 1.0 - smoothstep(fade.x, fade.y, distanceOut);
  // Near the horizon metres of floor squeeze into a few pixels, so a fade by floor distance turns into a hard line;
  // fading by the view ray's elevation keeps the gradient soft on screen at any fov.
  vec3 towardFloor = normalize(vFloorPosition - cameraPosition);
  visible *= smoothstep(grazingFade.x, grazingFade.y, -towardFloor.y) * presence;
  gl_FragColor = vec4(mix(clearColour, max(floorColour, 0.0) * gain * shade, visible), 1.0);
  #include <colorspace_fragment>
}`;

/** The floor quad over `rectangle`, on the plane y = height + slope[0] x + slope[1] z (two triangles, facing +y). */
export function buildGroundGeometry(rectangle, height, slope) {
  const { minX, minZ, sizeX, sizeZ } = rectangle;
  const corners = [[minX, minZ], [minX, minZ + sizeZ], [minX + sizeX, minZ + sizeZ], [minX + sizeX, minZ]];
  const positions = corners.flatMap(([x, z]) => [x, height + slope[0] * x + slope[1] * z, z]);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);  // counter-clockwise seen from above
  geometry.computeBoundingSphere();
  return geometry;
}

/** Decode the ground image; rejects on an HTTP error or a broken file. */
async function decodeGroundImage(url) {
  const image = new Image();
  image.decoding = "async";
  image.src = url;
  await image.decode();
  return image;
}

function makeGroundTexture(image, renderer) {
  const texture = new THREE.Texture(image);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.anisotropy = Math.min(GROUND.MAX_ANISOTROPY, renderer.capabilities.getMaxAnisotropy());
  texture.needsUpdate = true;
  return texture;
}

function makeFieldTexture(bytes) {
  const texture = new THREE.DataTexture(bytes, GROUND.FIELD_RESOLUTION, GROUND.FIELD_RESOLUTION, THREE.RedFormat, THREE.UnsignedByteType);
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  return texture;
}

function makeGroundMaterial(ground, rectangle, groundTexture, fieldTexture, fieldMaxM) {
  const cosine = Math.cos(GROUND.SECOND_SAMPLE_ROTATION_RAD) / GROUND.SECOND_SAMPLE_SCALE;
  const sine = Math.sin(GROUND.SECOND_SAMPLE_ROTATION_RAD) / GROUND.SECOND_SAMPLE_SCALE;
  return new THREE.ShaderMaterial({
    vertexShader: VERTEX_SHADER,
    fragmentShader: FRAGMENT_SHADER,
    uniforms: {
      groundMap: { value: groundTexture },
      distanceField: { value: fieldTexture },
      fieldRectangle: { value: new THREE.Vector4(rectangle.minX, rectangle.minZ, rectangle.sizeX, rectangle.sizeZ) },
      fieldRange: { value: new THREE.Vector2(GROUND.FIELD_MIN_M, fieldMaxM) },
      metresPerTile: { value: ground.metresPerTile },
      secondSampleTransform: { value: new THREE.Matrix2().set(cosine, -sine, sine, cosine) },
      gain: { value: new THREE.Vector3(...ground.gain) },
      clearColour: { value: new THREE.Color() },
      fade: { value: new THREE.Vector2(ground.fadeStartM, ground.fadeEndM) },
      contactShadow: { value: new THREE.Vector2(ground.contactWidthM, ground.contactStrength) },
      grazingFade: { value: new THREE.Vector2(...GROUND.GRAZING_FADE_SINE) },
      presence: { value: 1 },
    },
    depthTest: true,
    depthWrite: false,
    toneMapped: false,
  });
}

/** Create the (empty) ground layer in `scene`. Call load() once. Returns { load, setPresence, dispose, debugState }. */
export function createGroundLayer({ scene, renderer, requestRender }) {
  const status = { textureUrl: null, problem: null, loadStarted: false, loadSettled: false, drawn: false };
  let mesh = null;
  let disposed = false;

  function addGroundMesh(ground, image) {
    const rectangle = groundRectangle(ground.footprint, ground.fadeEndM);
    const fieldMaxM = ground.fadeEndM + GROUND.FIELD_MARGIN_M;
    const field = bakeDistanceField(ground.footprint, rectangle, GROUND.FIELD_RESOLUTION, GROUND.FIELD_MIN_M, fieldMaxM);
    const material = makeGroundMaterial(ground, rectangle, makeGroundTexture(image, renderer), makeFieldTexture(field), fieldMaxM);
    mesh = new THREE.Mesh(buildGroundGeometry(rectangle, ground.height, ground.slope), material);
    mesh.name = "ground";
    mesh.renderOrder = GROUND.RENDER_ORDER;
    mesh.frustumCulled = false;
    // Follow the renderer's clear colour, so a change to it never leaves a ring of the old colour.
    mesh.onBeforeRender = (activeRenderer) => activeRenderer.getClearColor(material.uniforms.clearColour.value);
    scene.add(mesh);
    status.drawn = true;
    requestRender();
  }

  return {
    /** Check the scene's ground entry, decode its texture, then add the plane. Never throws. */
    async load(sceneDescription, sceneUrl) {
      if (status.loadStarted || disposed) return;
      status.loadStarted = true;
      try {
        const { ground, problem } = checkGroundEntry(sceneDescription.ground, sceneUrl);
        status.problem = problem;
        if (problem) console.warn(`viewer: ${problem}`);
        if (!ground) return;
        status.textureUrl = ground.textureUrl;
        let image;
        try {
          image = await decodeGroundImage(ground.textureUrl);
        } catch (imageError) {
          if (disposed) return;
          status.problem = `ground: texture ${ground.textureUrl} failed to load; drawing no ground`;
          console.warn(`viewer: ${status.problem}`, imageError);
          return;
        }
        if (!disposed) addGroundMesh(ground, image);
      } finally {
        status.loadSettled = true;
      }
    },
    /** 0..1: how much of the floor shows (the core passes 1 minus the photo view's opacity). Cheap; call per frame. */
    setPresence(amount) {
      if (mesh) mesh.material.uniforms.presence.value = amount;
    },
    dispose() {
      disposed = true;
      if (!mesh) return;
      const { uniforms } = mesh.material;
      uniforms.groundMap.value.dispose();
      uniforms.distanceField.value.dispose();
      mesh.geometry.dispose();
      mesh.material.dispose();
      scene.remove(mesh);
      mesh = null;
    },
    /** Dev pages and tests: what the layer holds. */
    debugState: () => ({ ...status, mesh }),
  };
}
