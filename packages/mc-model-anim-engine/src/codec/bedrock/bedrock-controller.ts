/** Bedrock *.animation_controllers.json 双向无损编解码器。 */
import {
  asObject,
  format,
  parseJsonc,
  readNumber,
  readString,
  type JsonObject
} from '@workbench/shared/jsonc'
import type {
  AnimationController,
  ControllerAnimationRef,
  ControllerState,
  ControllerTransition,
  SceneDiagnostic
} from '../../ir'
import type { CodecEncodeOptions, CodecEncodeResult, ControllerCodecDecodeResult } from '../types'

function decodeTransitions(raw: unknown): ControllerTransition[] {
  if (!Array.isArray(raw)) return []
  const out: ControllerTransition[] = []
  for (const item of raw) {
    const obj = asObject(item)
    if (!obj) continue
    if (typeof obj['state'] === 'string' && typeof obj['condition'] === 'string') {
      out.push({ targetState: obj['state'], condition: obj['condition'] })
      continue
    }
    for (const [targetState, cond] of Object.entries(obj)) {
      out.push({ targetState, condition: readString(cond, '1.0') })
    }
  }
  return out
}

function decodeAnimations(raw: unknown): ControllerAnimationRef[] {
  if (!Array.isArray(raw)) return []
  const out: ControllerAnimationRef[] = []
  for (const item of raw) {
    if (typeof item === 'string') {
      out.push(item)
      continue
    }
    const obj = asObject(item)
    if (!obj) continue
    const rec: Record<string, string> = {}
    for (const [k, v] of Object.entries(obj)) rec[k] = readString(v, '1.0')
    out.push(rec)
  }
  return out
}

function readRemapCurve(raw: JsonObject | null): Record<string, number> | undefined {
  if (!raw) return undefined
  const remapCurve: Record<string, number> = {}
  for (const [rk, rv] of Object.entries(raw)) {
    const n = readNumber(rv)
    if (n !== null) remapCurve[rk] = n
  }
  return remapCurve
}

function decodeVariables(raw: JsonObject | null): ControllerState['variables'] | undefined {
  if (!raw) return undefined
  const out: Record<
    string,
    { readonly input: string; readonly remapCurve?: Readonly<Record<string, number>> }
  > = {}
  for (const [name, val] of Object.entries(raw)) {
    const obj = asObject(val)
    if (!obj) continue
    const remapCurve = readRemapCurve(asObject(obj['remap_curve']))
    out[name] = {
      input: readString(obj['input']),
      ...(remapCurve ? { remapCurve } : {})
    }
  }
  return out
}

function decodeStringList(raw: unknown): readonly string[] | undefined {
  if (!Array.isArray(raw)) return undefined
  return raw.filter((v): v is string => typeof v === 'string')
}

function decodeState(raw: JsonObject): ControllerState {
  const blend = readNumber(raw['blend_transition'])
  const vars = decodeVariables(asObject(raw['variables']))
  const onEntry = decodeStringList(raw['on_entry'])
  const onExit = decodeStringList(raw['on_exit'])
  return {
    animations: decodeAnimations(raw['animations']),
    transitions: decodeTransitions(raw['transitions']),
    ...(blend !== null ? { blendTransition: blend } : {}),
    ...(typeof raw['blend_via_shortest_path'] === 'boolean'
      ? { blendViaShortestPath: raw['blend_via_shortest_path'] }
      : {}),
    ...(onEntry ? { onEntry } : {}),
    ...(onExit ? { onExit } : {}),
    ...(vars ? { variables: vars } : {})
  }
}

export function decodeControllerStates(
  rawStates: JsonObject | null
): Record<string, ControllerState> {
  const states: Record<string, ControllerState> = {}
  if (!rawStates) return states
  for (const [stateName, stateVal] of Object.entries(rawStates)) {
    const stateObj = asObject(stateVal)
    if (stateObj) states[stateName] = decodeState(stateObj)
  }
  return states
}

/** 解析 Bedrock 动画控制器 JSON。 */
export function decodeBedrockControllers(text: string): ControllerCodecDecodeResult {
  const diagnostics: SceneDiagnostic[] = []
  const root = asObject(parseJsonc(text))
  const ctrlsObj = root ? asObject(root['animation_controllers']) : null
  if (!ctrlsObj) {
    diagnostics.push({
      severity: 'error',
      code: 'controller_invalid_json',
      message: '无法解析动画控制器 JSON'
    })
    return { controllers: [], diagnostics }
  }
  const controllers: AnimationController[] = []
  for (const [name, rawVal] of Object.entries(ctrlsObj)) {
    const obj = asObject(rawVal)
    if (!obj) continue
    controllers.push({
      id: name,
      name,
      initialState: readString(obj['initial_state'], 'default'),
      states: decodeControllerStates(asObject(obj['states']))
    })
  }
  return { controllers, diagnostics }
}

function encodeState(state: ControllerState): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  if (state.animations.length > 0) out['animations'] = state.animations
  if (state.transitions.length > 0) {
    out['transitions'] = state.transitions.map((t) => ({ [t.targetState]: t.condition }))
  }
  if (state.blendTransition !== undefined) out['blend_transition'] = state.blendTransition
  if (state.blendViaShortestPath !== undefined) {
    out['blend_via_shortest_path'] = state.blendViaShortestPath
  }
  if (state.onEntry && state.onEntry.length > 0) out['on_entry'] = state.onEntry
  if (state.onExit && state.onExit.length > 0) out['on_exit'] = state.onExit
  if (state.variables) {
    const vars: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(state.variables)) {
      vars[k] = {
        input: v.input,
        ...(v.remapCurve ? { remap_curve: v.remapCurve } : {})
      }
    }
    out['variables'] = vars
  }
  return out
}

export function encodeControllerStates(
  statesMap: Readonly<Record<string, ControllerState>>
): Record<string, unknown> {
  const states: Record<string, unknown> = {}
  for (const [sName, sVal] of Object.entries(statesMap)) {
    states[sName] = encodeState(sVal)
  }
  return states
}

/** 序列化 Bedrock 动画控制器列表为标准 JSON。 */
export function encodeBedrockControllers(
  controllers: readonly AnimationController[],
  options: CodecEncodeOptions = {}
): CodecEncodeResult {
  const map: Record<string, unknown> = {}
  for (const ctrl of controllers) {
    map[ctrl.name] = {
      initial_state: ctrl.initialState,
      states: encodeControllerStates(ctrl.states)
    }
  }
  return {
    text: `${format({ format_version: options.formatVersion ?? '1.10.0', animation_controllers: map }, '')}\n`,
    diagnostics: []
  }
}
