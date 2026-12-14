/** 编辑器相关 MCP 工具英文名称与描述：机器翻译，未经人工复审，不确定准确性。 */
export default {
  studio_ui_sessions: {
    title: 'List editor UI sessions',
    desc: 'List open studio editor windows, tabs, and dirty states'
  },
  studio_ui_open: {
    title: 'Open UI file in editor',
    desc: 'Open a project or JSON UI file in the studio editor and focus it'
  },
  studio_ui_inspect: {
    title: 'Inspect UI tree and diagnostics',
    desc: 'Read editable tree, layout rectangles, labels, and diagnostics from memory'
  },
  studio_ui_screenshot: {
    title: 'Capture UI preview screenshot',
    desc: 'Render the current JSON UI offline and return a PNG image with metadata'
  },
  studio_ui_design_assets: {
    title: 'List UI design assets',
    desc: 'List pack:// textures and reusable control refs from the resource pack stack'
  },
  studio_ui_design_preview: {
    title: 'Preview HTML design mockup',
    desc: 'Compile a zero-script HTML/CSS/SVG visual mockup with <mc-control> and pack:// textures'
  },
  studio_ui_mutate: {
    title: 'Edit single UI control',
    desc: 'Apply one edit in memory (defaults to isolated draft proposal for review)'
  },
  studio_ui_batch: {
    title: 'Batch edit UI controls',
    desc: 'Apply multiple UI edits atomically (defaults to isolated draft proposal for diff)'
  },
  studio_ui_checkpoint: {
    title: 'Manage UI checkpoints',
    desc: 'Create, list, or roll back in-memory session checkpoints'
  },
  studio_ui_undo: {
    title: 'Undo or redo UI edit',
    desc: 'Step undo or redo in the in-memory UI session and sync the canvas'
  },
  studio_ui_save: {
    title: 'Save UI session to disk',
    desc: 'Atomically write in-memory JSON UI changes to disk preserving comments'
  },
  studio_anim_sessions: {
    title: 'List model & animation sessions',
    desc: 'List open model/animation sessions, mounted clips, and pending drafts'
  },
  studio_anim_open: {
    title: 'Open model & animation session',
    desc: 'Open a project model/animation file or a builtin steve/alex virtual rig session'
  },
  studio_anim_inspect: {
    title: 'Inspect rig & pose kinematics',
    desc: 'Inspect bone hierarchy, rig constraints, clip stats, pose summary, and ground contact diagnostics'
  },
  studio_anim_render_sheet: {
    title: 'Render contact sheet',
    desc: 'Render a multi-angle or timeline contact sheet PNG and pose summary from the 3D viewport'
  },
  studio_anim_pose_ik: {
    title: 'Solve IK & pose controls',
    desc: 'Run full-body/local IK solving, mirroring, foot grounding, and local reset into the draft'
  },
  studio_anim_simulate_physics: {
    title: 'Simulate procedural physics',
    desc: 'Simulate projectile/drop trajectories or spring bone chains onto timeline keyframes'
  },
  studio_anim_edit_timeline: {
    title: 'Atomic batch edit timeline',
    desc: 'Apply up to 64 timeline keyframe, loop, trim, or speed-scale edits atomically with rollback'
  },
  studio_anim_rig_config: {
    title: 'Configure rig sidecar & pose library',
    desc: 'Manage joint limits, IK chains, physics groups, ground offset, bone aliases, and pose presets'
  },
  studio_anim_draft_ops: {
    title: 'Manage animation live drafts',
    desc: 'Inspect diff and preview, apply, or discard pending animation and rig sidecar drafts'
  },
  studio_anim_checkpoint: {
    title: 'Manage animation checkpoints & history',
    desc: 'Create or restore checkpoints including mounted clip and rig sidecar, or step undo/redo'
  },
  studio_anim_validate_save: {
    title: 'Validate & save animation to disk',
    desc: 'Validate bone naming, limits, and platform rules, save atomically, and optionally trigger reload'
  }
} as const
