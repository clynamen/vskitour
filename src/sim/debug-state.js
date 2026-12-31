// @ts-check
// Each graphics runtime creates one session of visual debugging controls.
// Written by src/ui/debug-settings.js (Menu → Settings → Debug), read by
// render modules (skier-contacts.js, skier.js, powder.js) each frame.
// Session-only: not persisted across reloads.

const defaults = {
  // Ski sink depth in metres. Default 0.028 matches the original constant.
  skiSink: 0.028,

  // When true, ski bone meshes render with a bright magenta debug material.
  skiDebugColor: false,

  // When true, ALL skier meshes render with debug colors (body=cyan,
  // boots=orange, poles=yellow, skis=magenta) to identify any body part.
  allDebugColor: false,

  // When false, the entire skier rig is hidden. If the white spot persists
  // with the skier hidden, it is NOT part of the skier model.
  skierVisible: true,

  // When false, powder spray particles are not emitted or updated.
  powderEnabled: true,

  // When false, the skier's meshes do not cast shadows.
  skierShadows: true,
}
export const debugDefaults = Object.freeze(defaults)

export function createDebugState() {
  return { ...debugDefaults }
}
