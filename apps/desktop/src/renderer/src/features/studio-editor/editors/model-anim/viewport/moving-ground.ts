/** 程序化 GLSL3 移动地面网格：通过 uniform 零重建平移棋盘地面，匹配步态速度预览。 */
import * as THREE from 'three'

export const MOVING_GROUND_Y = -0.005
export const MOVING_GROUND_RENDER_ORDER = -2
const DEFAULT_PLANE_SIZE = 256
const DEFAULT_TILE_SIZE = 16

export interface MovingGroundOptions {
  readonly planeSize?: number
  readonly tileSize?: number
  readonly pixelsPerMeter?: number
}

interface MovingGroundStepInput {
  readonly enabled: boolean
  readonly playing: boolean
  readonly speed: number
  readonly angleDeg: number
  readonly dtSec: number
}

export interface MovingGroundController {
  readonly mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>
  readonly material: THREE.ShaderMaterial
  readonly geometry: THREE.PlaneGeometry
  step(input: MovingGroundStepInput): void
  setTileSize(tileSize: number): void
  resetOffset(): void
  dispose(): void
}

function buildMovingGroundShaders(): {
  readonly vertexShader: string
  readonly fragmentShader: string
} {
  const vertexShader = `
out vec2 vWorldXZ;
out vec2 vLocalXZ;

void main() {
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vWorldXZ = worldPos.xz;
  vLocalXZ = worldPos.xz;
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`
  const fragmentShader = `
uniform vec2 uGroundOffset;
uniform float uTileSize;
uniform vec3 uBaseColorA;
uniform vec3 uBaseColorB;
uniform vec3 uGridColor;
uniform vec3 uMajorGridColor;
uniform float uFadeRadius;

in vec2 vWorldXZ;
in vec2 vLocalXZ;
out vec4 fragColor;

void main() {
  float tile = max(1.0, uTileSize);
  vec2 uv = (vWorldXZ + uGroundOffset) / tile;
  vec2 cell = floor(uv);
  float checker = mod(cell.x + cell.y, 2.0);
  vec3 base = mix(uBaseColorA, uBaseColorB, abs(checker));

  vec2 gridFrac = abs(fract(uv - 0.5) - 0.5) / max(fwidth(uv), vec2(1e-4));
  float minorLine = 1.0 - min(min(gridFrac.x, gridFrac.y), 1.0);

  vec2 majorUv = uv * 0.25;
  vec2 majorFrac = abs(fract(majorUv - 0.5) - 0.5) / max(fwidth(majorUv), vec2(1e-4));
  float majorLine = 1.0 - min(min(majorFrac.x, majorFrac.y), 1.0);

  vec3 col = mix(base, uGridColor, minorLine * 0.45);
  col = mix(col, uMajorGridColor, majorLine * 0.65);

  float dist = length(vLocalXZ);
  float alpha = 1.0 - smoothstep(uFadeRadius * 0.55, uFadeRadius, dist);
  if (alpha <= 0.002) discard;

  fragColor = linearToOutputTexel(vec4(col, alpha * 0.86));
}
`
  return { vertexShader, fragmentShader }
}

function createMovingGroundMaterial(planeSize: number, tileSize: number): THREE.ShaderMaterial {
  const { vertexShader, fragmentShader } = buildMovingGroundShaders()
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader,
    fragmentShader,
    transparent: true,
    depthTest: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uGroundOffset: { value: new THREE.Vector2(0, 0) },
      uTileSize: { value: tileSize },
      uBaseColorA: { value: new THREE.Color(0x1e242b) },
      uBaseColorB: { value: new THREE.Color(0x252c34) },
      uGridColor: { value: new THREE.Color(0x475569) },
      uMajorGridColor: { value: new THREE.Color(0x64748b) },
      uFadeRadius: { value: planeSize * 0.48 }
    }
  })
}

function wrapOffset(val: number, period: number): number {
  if (period <= 0) return val
  const m = val % period
  return m < 0 ? m + period : m
}

function advanceGroundOffset(
  material: THREE.ShaderMaterial,
  input: MovingGroundStepInput,
  cfg: { readonly pixelsPerMeter: number; readonly defaultTileSize: number }
): void {
  if (!input.enabled || !input.playing || input.dtSec <= 0 || !Number.isFinite(input.dtSec)) {
    return
  }
  const speed = Number.isFinite(input.speed) ? input.speed : 0
  const rad = ((Number.isFinite(input.angleDeg) ? input.angleDeg : 0) * Math.PI) / 180
  const distPx = speed * cfg.pixelsPerMeter * input.dtSec
  const offsetVec = material.uniforms['uGroundOffset']?.value as THREE.Vector2 | undefined
  if (!offsetVec) return
  const tileSize = Number(material.uniforms['uTileSize']?.value ?? cfg.defaultTileSize)
  const period = Math.max(1, tileSize * 8)
  offsetVec.x = wrapOffset(offsetVec.x + Math.cos(rad) * distPx, period)
  offsetVec.y = wrapOffset(offsetVec.y + Math.sin(rad) * distPx, period)
}

/** 创建基于 GLSL3 uniform 零几何重建的移动地面平面控制器。 */
export function createMovingGround(options: MovingGroundOptions = {}): MovingGroundController {
  const planeSize = Math.max(32, options.planeSize ?? DEFAULT_PLANE_SIZE)
  const initialTileSize = Math.max(1, options.tileSize ?? DEFAULT_TILE_SIZE)
  const pixelsPerMeter = Math.max(1, options.pixelsPerMeter ?? DEFAULT_TILE_SIZE)
  const geometry = new THREE.PlaneGeometry(planeSize, planeSize, 1, 1)
  geometry.rotateX(-Math.PI * 0.5)

  const material = createMovingGroundMaterial(planeSize, initialTileSize)
  const mesh = new THREE.Mesh(geometry, material)
  mesh.name = 'moving_ground_plane'
  mesh.position.set(0, MOVING_GROUND_Y, 0)
  mesh.renderOrder = MOVING_GROUND_RENDER_ORDER
  mesh.visible = false

  return {
    mesh,
    material,
    geometry,
    step(input: MovingGroundStepInput): void {
      mesh.visible = input.enabled
      advanceGroundOffset(material, input, { pixelsPerMeter, defaultTileSize: initialTileSize })
    },
    setTileSize(tileSize: number): void {
      const u = material.uniforms['uTileSize']
      if (u) u.value = Math.max(1, Number.isFinite(tileSize) ? tileSize : initialTileSize)
    },
    resetOffset(): void {
      const offsetVec = material.uniforms['uGroundOffset']?.value as THREE.Vector2 | undefined
      offsetVec?.set(0, 0)
    },
    dispose(): void {
      mesh.removeFromParent()
      geometry.dispose()
      material.dispose()
    }
  }
}
