/** 基于 @dimforge/rapier3d-compat 的 PhysicsWorldPort 桌面端刚体适配器。 */
import {
  DEFAULT_PX_PER_METER,
  type PhysicsObbBodySpec,
  type PhysicsSimulationRequest,
  type PhysicsStepSample,
  type PhysicsWorldPort,
  type Vec3,
  type Vec4
} from '@workbench/mc-model-anim-engine'
import { ensureRapierReady, type RapierModule } from './rapier-loader'

const MAX_DURATION_SEC = 30
const MIN_DT_SEC = 1 / 240
const MAX_DT_SEC = 0.1
const MAX_SUBSTEPS = 16

function assertFiniteVec(v: readonly number[], label: string): void {
  for (let i = 0; i < v.length; i++) {
    if (!Number.isFinite(v[i])) throw new RangeError(`${label} 包含无效非有限数值`)
  }
}

function assertFiniteScalars(vals: readonly number[], label: string): void {
  for (let i = 0; i < vals.length; i++) {
    if (!Number.isFinite(vals[i])) throw new RangeError(`${label} 必须为有限数值`)
  }
}

function validatePositiveVec3(v: readonly number[], label: string): void {
  assertFiniteVec(v, label)
  for (let i = 0; i < v.length; i++) {
    if ((v[i] ?? 0) <= 0) throw new RangeError(`${label} 分量必须大于 0`)
  }
}

function validateAndNormalizeRequest(req: PhysicsSimulationRequest) {
  const { world, body } = req
  assertFiniteVec(world.gravity, 'world.gravity')
  assertFiniteScalars(
    [
      world.groundY,
      world.groundFriction,
      world.groundRestitution,
      world.substeps,
      req.dt,
      req.maxDurationSec
    ],
    '世界参数与模拟步长'
  )
  if (
    world.pxPerMeter !== undefined &&
    (!Number.isFinite(world.pxPerMeter) || world.pxPerMeter <= 0)
  ) {
    throw new RangeError('world.pxPerMeter 必须为大于 0 的有限数值')
  }
  if (
    req.sleepSpeedThreshold !== undefined &&
    (!Number.isFinite(req.sleepSpeedThreshold) || req.sleepSpeedThreshold < 0)
  ) {
    throw new RangeError('sleepSpeedThreshold 必须为非负有限数值')
  }
  validatePositiveVec3(body.halfExtents, 'body.halfExtents')
  assertFiniteVec(body.centerOffset, 'body.centerOffset')
  if (body.compoundBoxes) {
    for (const box of body.compoundBoxes) {
      validatePositiveVec3(box.halfExtents, 'compoundBoxes.halfExtents')
      assertFiniteVec(box.centerOffset, 'compoundBoxes.centerOffset')
    }
  }
  assertFiniteVec(body.initialPos, 'body.initialPos')
  assertFiniteVec(body.initialQuat, 'body.initialQuat')
  assertFiniteVec(body.initialLinearVel, 'body.initialLinearVel')
  assertFiniteVec(body.initialAngularVel, 'body.initialAngularVel')
  assertFiniteScalars(
    [body.mass, body.restitution, body.friction, body.linearDamping, body.angularDamping],
    '刚体物理参数'
  )
  if (body.mass <= 0) throw new RangeError('刚体质量必须大于 0')
  const pxPerMeter = world.pxPerMeter ?? DEFAULT_PX_PER_METER
  const dt = Math.min(MAX_DT_SEC, Math.max(MIN_DT_SEC, req.dt))
  const substeps = Math.min(MAX_SUBSTEPS, Math.max(1, Math.round(world.substeps)))
  const maxDurationSec = Math.min(MAX_DURATION_SEC, Math.max(dt, req.maxDurationSec))
  return { pxPerMeter, dt, substeps, maxDurationSec }
}

function buildBodyColliders(opts: {
  readonly RAPIER: RapierModule
  readonly world: InstanceType<RapierModule['World']>
  readonly rigidBody: InstanceType<RapierModule['RigidBody']>
  readonly body: PhysicsObbBodySpec
  readonly pxPerMeter: number
}): InstanceType<RapierModule['Collider']>[] {
  const { RAPIER, world, rigidBody, body, pxPerMeter } = opts
  const boxes =
    body.compoundBoxes && body.compoundBoxes.length > 0
      ? body.compoundBoxes
      : [{ halfExtents: body.halfExtents, centerOffset: body.centerOffset }]
  const safeMass = Math.max(1e-4, body.mass)
  const safeRestitution = Math.max(0, Math.min(1, body.restitution))
  const safeFriction = Math.max(0, body.friction)
  const volumes = boxes.map((box) => {
    const hx = Math.max(0.005, box.halfExtents[0] / pxPerMeter)
    const hy = Math.max(0.005, box.halfExtents[1] / pxPerMeter)
    const hz = Math.max(0.005, box.halfExtents[2] / pxPerMeter)
    return 8 * hx * hy * hz
  })
  const totalVolume = volumes.reduce((acc, v) => acc + v, 0)
  return boxes.map((box, idx) => {
    const vol = volumes[idx] ?? 0
    const boxMass =
      totalVolume > 1e-12
        ? Math.max(1e-4, safeMass * (vol / totalVolume))
        : Math.max(1e-4, safeMass / boxes.length)
    const desc = RAPIER.ColliderDesc.cuboid(
      Math.max(0.005, box.halfExtents[0] / pxPerMeter),
      Math.max(0.005, box.halfExtents[1] / pxPerMeter),
      Math.max(0.005, box.halfExtents[2] / pxPerMeter)
    )
      .setTranslation(
        box.centerOffset[0] / pxPerMeter,
        box.centerOffset[1] / pxPerMeter,
        box.centerOffset[2] / pxPerMeter
      )
      .setMass(boxMass)
      .setRestitution(safeRestitution)
      .setFriction(safeFriction)
    return world.createCollider(desc, rigidBody)
  })
}

function countActiveContacts(
  world: InstanceType<RapierModule['World']>,
  colliders: readonly InstanceType<RapierModule['Collider']>[]
): number {
  let count = 0
  for (const col of colliders) {
    world.contactPairsWith(col, (other) => {
      world.contactPair(col, other, (manifold) => {
        count += manifold.numContacts()
      })
    })
  }
  return count
}

function readBodySample(
  rigidBody: InstanceType<RapierModule['RigidBody']>,
  opts: {
    readonly time: number
    readonly pxPerMeter: number
    readonly contactCount: number
    readonly sleeping: boolean
  }
): PhysicsStepSample {
  const t = rigidBody.translation()
  const r = rigidBody.rotation()
  const lv = rigidBody.linvel()
  const av = rigidBody.angvel()
  const s = opts.pxPerMeter
  const position: Vec3 = [t.x * s, t.y * s, t.z * s]
  const quaternion: Vec4 = [r.x, r.y, r.z, r.w]
  const linearVel: Vec3 = [lv.x * s, lv.y * s, lv.z * s]
  const angularVel: Vec3 = [av.x, av.y, av.z]
  return {
    time: opts.time,
    position,
    quaternion,
    linearVel,
    angularVel,
    contactCount: opts.contactCount,
    sleeping: opts.sleeping
  }
}

function setupWorldEntities(opts: {
  readonly RAPIER: RapierModule
  readonly world: InstanceType<RapierModule['World']>
  readonly req: PhysicsSimulationRequest
  readonly pxPerMeter: number
}) {
  const { RAPIER, world, req, pxPerMeter } = opts
  const groundDesc = RAPIER.ColliderDesc.cuboid(500, 0.5, 500)
    .setTranslation(0, req.world.groundY / pxPerMeter - 0.5, 0)
    .setFriction(Math.max(0, req.world.groundFriction))
    .setRestitution(Math.max(0, Math.min(1, req.world.groundRestitution)))
  world.createCollider(groundDesc)

  const { body } = req
  const rbDesc = RAPIER.RigidBodyDesc.dynamic()
    .setTranslation(
      body.initialPos[0] / pxPerMeter,
      body.initialPos[1] / pxPerMeter,
      body.initialPos[2] / pxPerMeter
    )
    .setRotation({
      x: body.initialQuat[0],
      y: body.initialQuat[1],
      z: body.initialQuat[2],
      w: body.initialQuat[3]
    })
    .setLinvel(
      body.initialLinearVel[0] / pxPerMeter,
      body.initialLinearVel[1] / pxPerMeter,
      body.initialLinearVel[2] / pxPerMeter
    )
    .setAngvel({
      x: body.initialAngularVel[0],
      y: body.initialAngularVel[1],
      z: body.initialAngularVel[2]
    })
    .setLinearDamping(Math.max(0, body.linearDamping))
    .setAngularDamping(Math.max(0, body.angularDamping))
    .setCcdEnabled(true)
  const rigidBody = world.createRigidBody(rbDesc)
  const colliders = buildBodyColliders({ RAPIER, world, rigidBody, body, pxPerMeter })
  return { rigidBody, colliders }
}

function stepSubstepsWithContactCapture(opts: {
  readonly world: InstanceType<RapierModule['World']>
  readonly rigidBody: InstanceType<RapierModule['RigidBody']>
  readonly colliders: readonly InstanceType<RapierModule['Collider']>[]
  readonly substeps: number
}): number {
  const { world, rigidBody, colliders, substeps } = opts
  let maxContacts = 0
  let bounced = false
  let prevSubVy = rigidBody.linvel().y
  for (let s = 0; s < substeps; s++) {
    world.step()
    const c = countActiveContacts(world, colliders)
    if (c > maxContacts) maxContacts = c
    const curSubVy = rigidBody.linvel().y
    if (prevSubVy < -0.05 && curSubVy > 0.05) bounced = true
    prevSubVy = curSubVy
  }
  return bounced && maxContacts === 0 ? 1 : maxContacts
}

function isBodyQuiet(sample: PhysicsStepSample, speedThresholdPx: number): boolean {
  const linSpeed = Math.hypot(sample.linearVel[0], sample.linearVel[1], sample.linearVel[2])
  const angSpeed = Math.hypot(sample.angularVel[0], sample.angularVel[1], sample.angularVel[2])
  return sample.contactCount > 0 && linSpeed <= speedThresholdPx && angSpeed <= 0.25
}

/** 创建实现 PhysicsWorldPort 的 Rapier3D WASM 刚体世界适配器。 */
export function createRapierWorldAdapter(): PhysicsWorldPort {
  return {
    async simulateObbBody(req: PhysicsSimulationRequest): Promise<readonly PhysicsStepSample[]> {
      const { pxPerMeter, dt, substeps, maxDurationSec } = validateAndNormalizeRequest(req)
      const RAPIER = await ensureRapierReady()
      const maxSteps = Math.max(1, Math.ceil(maxDurationSec / dt))
      const sleepThreshold = req.sleepSpeedThreshold ?? 1.5
      const sleepMinTime = req.sleepMinTimeSec ?? 0.2

      let world: InstanceType<RapierModule['World']> | null = null
      try {
        world = new RAPIER.World({
          x: req.world.gravity[0] / pxPerMeter,
          y: req.world.gravity[1] / pxPerMeter,
          z: req.world.gravity[2] / pxPerMeter
        })
        const { rigidBody, colliders } = setupWorldEntities({ RAPIER, world, req, pxPerMeter })
        world.timestep = dt / substeps
        const samples: PhysicsStepSample[] = [
          readBodySample(rigidBody, { time: 0, pxPerMeter, contactCount: 0, sleeping: false })
        ]
        let quietAccum = 0
        for (let stepIdx = 1; stepIdx <= maxSteps; stepIdx++) {
          const contactCount = stepSubstepsWithContactCapture({
            world,
            rigidBody,
            colliders,
            substeps
          })
          const raw = readBodySample(rigidBody, {
            time: Number((stepIdx * dt).toFixed(6)),
            pxPerMeter,
            contactCount,
            sleeping: false
          })
          quietAccum = isBodyQuiet(raw, sleepThreshold) ? quietAccum + dt : 0
          const sleeping = rigidBody.isSleeping() || quietAccum >= sleepMinTime
          samples.push(sleeping ? { ...raw, sleeping: true } : raw)
          if (sleeping) break
        }
        return samples
      } finally {
        world?.free()
      }
    }
  }
}
