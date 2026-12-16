import { describe, expect, it } from 'vitest'
import {
  computeBoxFacePixelRects,
  computeBoxFaceUvs,
  eulerFromQuat,
  evaluateBezierSegment,
  interpolateCatmullRom,
  mat4FromQuat,
  mat4Invert,
  mat4Multiply,
  quatFromEuler,
  quatRotateVec3,
  resolveCatmullNeighbors,
  rotateFaceUvCorners,
  solveBezierParameter,
  transferCubeOrigin,
  vec3Add,
  vec3Scale,
  vec3Sub
} from './index'

describe('math 四元数与矩阵', () => {
  it('ZYX 与 XYZ 欧拉角与四元数互转往返一致', () => {
    const euler = [25, -40, 15] as const
    const qZyx = quatFromEuler(euler, 'ZYX')
    const roundZyx = eulerFromQuat(qZyx, 'ZYX')
    expect(roundZyx[0]).toBeCloseTo(euler[0], 4)
    expect(roundZyx[1]).toBeCloseTo(euler[1], 4)
    expect(roundZyx[2]).toBeCloseTo(euler[2], 4)

    const qXyz = quatFromEuler(euler, 'XYZ')
    const roundXyz = eulerFromQuat(qXyz, 'XYZ')
    expect(roundXyz[0]).toBeCloseTo(euler[0], 4)
    expect(roundXyz[1]).toBeCloseTo(euler[1], 4)
    expect(roundXyz[2]).toBeCloseTo(euler[2], 4)
  })

  it('4x4 矩阵求逆满足 M * M^-1 = I', () => {
    const m = mat4FromQuat(quatFromEuler([30, 45, -20], 'ZYX'), [4, -2, 7], [1.5, 2, 0.5])
    const inv = mat4Invert(m)
    expect(inv).not.toBeNull()
    if (!inv) return
    const prod = mat4Multiply(m, inv)
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 4; c++) {
        expect(prod[c * 4 + r]).toBeCloseTo(r === c ? 1 : 0, 5)
      }
    }
  })
})

describe('math 曲线与 Bezier 求解', () => {
  it('牛顿 Bezier 反解精度优于 1e-5', () => {
    const u = solveBezierParameter(0.42, 0.2, 0.8)
    const inv = 1 - u
    const x = 3 * inv * inv * u * 0.2 + 3 * inv * u * u * 0.8 + u * u * u
    expect(x).toBeCloseTo(0.42, 5)

    const val = evaluateBezierSegment(
      { dt: 2, v0: 0, v1: 90, rightTime: 0.5, rightValue: 10, leftTime: -0.5, leftValue: -10 },
      0.5
    )
    expect(val).toBeCloseTo(45, 4)
  })

  it('Catmull-Rom 边界与循环回绕索引正确', () => {
    expect(interpolateCatmullRom([0, 10, 20, 30], 0.5)).toBeCloseTo(15, 6)
    expect(resolveCatmullNeighbors(0, 4, true)).toEqual([2, 0, 1, 2])
    expect(resolveCatmullNeighbors(2, 4, true)).toEqual([1, 2, 3, 1])
    expect(resolveCatmullNeighbors(0, 4, false)).toEqual([0, 0, 1, 2])
  })
})

describe('math Box UV 与枢轴补偿', () => {
  it('Box UV mirrorUv 互换 east/west 且 1/64 内缩符号正确', () => {
    const normal = computeBoxFacePixelRects([4, 8, 4], [0, 0], {
      mirrorUv: false,
      boxUvFloatSize: false
    })
    const mirrored = computeBoxFacePixelRects([4, 8, 4], [0, 0], {
      mirrorUv: true,
      boxUvFloatSize: false
    })
    expect(mirrored.east).toEqual([normal.west[2], normal.west[1], normal.west[0], normal.west[3]])
    expect(mirrored.west).toEqual([normal.east[2], normal.east[1], normal.east[0], normal.east[3]])

    const uvs = computeBoxFaceUvs([4, 8, 4], [0, 0], {
      textureWidth: 64,
      textureHeight: 64,
      mirrorUv: false,
      boxUvFloatSize: false
    })
    // up 面负方向 uv_size：u1 > u2 且 v1 > v2，内缩应使 u1 减小、u2 增大
    expect(uvs.up[0]).toBeLessThan(normal.up[0] / 64)
    expect(uvs.up[2]).toBeGreaterThan(normal.up[2] / 64)
    expect(uvs.up[1]).toBeLessThan(normal.up[1] / 64)
    expect(uvs.up[3]).toBeGreaterThan(normal.up[3] / 64)
  })

  it('Box UV 浮点尺寸 1e-7 容差向下取整与 boxUvFloatSize 开关', () => {
    const floored = computeBoxFacePixelRects([3.99999999, 7.9, 4.00000001], [0, 0], {
      mirrorUv: false,
      boxUvFloatSize: false
    })
    // w=4, h=7, d=4 -> north=[4, 4, 8, 11]
    expect(floored.north).toEqual([4, 4, 8, 11])

    const floatRects = computeBoxFacePixelRects([3.5, 7.5, 2.5], [0, 0], {
      mirrorUv: false,
      boxUvFloatSize: true
    })
    expect(floatRects.north).toEqual([2.5, 2.5, 6, 10])

    // 负尺寸在非浮点模式下使用 Math.floor(v + 1e-7)：-0.5 -> -1
    const negFloored = computeBoxFacePixelRects([-0.5, 4, 2], [0, 0], {
      mirrorUv: false,
      boxUvFloatSize: false
    })
    expect(negFloored.north).toEqual([2, 2, 1, 6])
  })

  it('Per-Face UV 旋转 0/90/180/270 度按 TL/TR/BL/BR 顺时针置换四角', () => {
    const c0 = rotateFaceUvCorners([0, 0, 16, 16], 0, [64, 64])
    const c90 = rotateFaceUvCorners([0, 0, 16, 16], 90, [64, 64])
    const c180 = rotateFaceUvCorners([0, 0, 16, 16], 180, [64, 64])
    const c270 = rotateFaceUvCorners([0, 0, 16, 16], 270, [64, 64])
    expect(c0).toEqual([
      [0, 1],
      [0.25, 1],
      [0, 0.75],
      [0.25, 0.75]
    ])
    // 90 度：[BL, TL, BR, TR]
    expect(c90).toEqual([c0[2], c0[0], c0[3], c0[1]])
    // 180 度：[BR, BL, TR, TL]
    expect(c180).toEqual([c0[3], c0[2], c0[1], c0[0]])
    // 270 度：[TR, BR, TL, BL]
    expect(c270).toEqual([c0[1], c0[3], c0[0], c0[2]])
  })

  it('transferCubeOrigin 移动枢轴后世界空间几何中心与角点严格不变', () => {
    const cube = {
      from: [-4, 2, -2] as const,
      to: [4, 14, 2] as const,
      origin: [0, 2, 0] as const,
      rotation: [35, -25, 18] as const
    }
    const worldPoint = (
      p: readonly [number, number, number],
      orig: readonly [number, number, number]
    ) => vec3Add(orig, quatRotateVec3(quatFromEuler(cube.rotation, 'ZYX'), vec3Sub(p, orig)))

    const centerBefore = worldPoint(vec3Scale(vec3Add(cube.from, cube.to), 0.5), cube.origin)
    const cornerBefore = worldPoint(cube.from, cube.origin)

    const next = transferCubeOrigin(cube, [6, 10, -3], 'ZYX')
    const centerAfter = worldPoint(vec3Scale(vec3Add(next.from, next.to), 0.5), next.origin)
    const cornerAfter = worldPoint(next.from, next.origin)

    expect(centerAfter[0]).toBeCloseTo(centerBefore[0], 6)
    expect(centerAfter[1]).toBeCloseTo(centerBefore[1], 6)
    expect(centerAfter[2]).toBeCloseTo(centerBefore[2], 6)
    expect(cornerAfter[0]).toBeCloseTo(cornerBefore[0], 6)
    expect(cornerAfter[1]).toBeCloseTo(cornerBefore[1], 6)
    expect(cornerAfter[2]).toBeCloseTo(cornerBefore[2], 6)
  })
})
