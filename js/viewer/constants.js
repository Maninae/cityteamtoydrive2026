// Tuning constants for the viewer (WS-E). Contract values (limits, poses, tiers) come from scene.json;
// everything here is a viewer-side judgment call with one home. Angles in degrees, lengths in metres.

/** Picking (docs/SPEC.md 0.3.4). */
export const PICK = Object.freeze({
  // An anchor hit is rejected when the splat surface along the same ray is this much in front of it.
  OCCLUDER_MARGIN_M: 0.15,
  // Projected fallback: nearest anchor within this many CSS px of the tap...
  FALLBACK_RADIUS_CSS_PX: 44,
  // ...whose depth along the ray is within this distance of the splat hit.
  FALLBACK_DEPTH_M: 0.1,
  // Spark ignores splats fainter than this when raycasting. Spark's default 0.2 missed whole box faces on
  // the placeholder (median splat opacity 0.16); 0.1 hit every test box. Recheck on the final splat.
  MIN_RAYCAST_OPACITY: 0.1,
});

/** Tap versus drag. */
export const TAP = Object.freeze({ MAX_MOVE_CSS_PX: 8, MAX_DURATION_MS: 300 });

/** Camera feel. */
export const CAMERA = Object.freeze({
  DAMPING_FACTOR: 0.08,
  ROTATE_SPEED: 0.6,
  ZOOM_SPEED: 0.8,
  NEAR_M: 0.01,
  FAR_M: 100,
  // orbitBy zoom: distance is multiplied by this per unit of `zoom` (positive zooms in).
  ZOOM_STEP_RATIO: 0.9,
  // Glides (focusToy, clearFocus, photo view) in ms; reduced motion cuts instead.
  GLIDE_MS: 700,
  // focusToy moves the orbit target this fraction of the way toward the anchor...
  FOCUS_TARGET_BLEND: 0.6,
  // ...but never more than this far from the scene's base target.
  FOCUS_TARGET_MAX_SHIFT_M: 0.45,
  // focusToy distance as a fraction of the way from far to near limit.
  FOCUS_DISTANCE_FRACTION: 0.6,
});

/** Idle sway (visitor mode only, never under prefers-reduced-motion). */
export const SWAY = Object.freeze({
  IDLE_MS: 6000,
  AMPLITUDE_DEG: 18,
  // One full left-right-left cycle takes 2*pi / this many seconds.
  ANGULAR_SPEED_RAD_PER_S: 0.25,
  // Sway eases in over this long so it never jumps.
  EASE_IN_MS: 1500,
});

/** Photo view. */
export const PHOTO = Object.freeze({
  // Zoom-in input past the near limit needed to enter: wheel deltaY sum, or pinch scale.
  ENTER_WHEEL_DELTA: 240,
  ENTER_PINCH_SCALE: 1.18,
  // Treat the camera as "at the near limit" within this fraction of it.
  NEAR_LIMIT_TOLERANCE: 0.02,
  CROSSFADE_MS: 350,
  // Zoom within the photo: 1 = whole image fits the canvas; exiting below this.
  MAX_ZOOM: 6,
  EXIT_ZOOM: 0.85,
  WHEEL_ZOOM_PER_DELTA: 0.0015,
  // The photo plane sits this far in front of the pose camera.
  PLANE_DISTANCE_M: 0.5,
});

/** Tier choice: upgrade only on a large, mouse-driven, fast device. */
export const TIERS = Object.freeze({
  UPGRADE_MIN_VIEWPORT_CSS_PX: [1024, 700],
  // SPEC 8.3: upgrade only when a first-tier frame costs under this (GPU timer, else frame gaps).
  UPGRADE_MAX_FRAME_MS: 20,
  // Frames measured after the warm-up frames (shader compiles, first sort) are discarded.
  FRAME_SAMPLE_COUNT: 20,
  WARMUP_FRAMES: 4,
  // Timer results arrive a frame or more late; stop waiting after this many extra frames.
  TIMER_RESULT_MAX_WAIT_FRAMES: 30,
  // Fewer non-disjoint timer readings than this and the probe falls back to frame gaps.
  MIN_VALID_TIMER_SAMPLES: 10,
  CROSSFADE_MS: 500,
  // After the cross-fade to the second tier, it is verified by presented-frame gaps (the GPU timer overstates
  // its sustained cost on Apple silicon: 20.4 ms by timer, frames still every 11.8 ms on an M4 Max).
  VERIFY_WARMUP_GAPS: 2,
  VERIFY_SAMPLE_GAPS: 30,
  // Median gap above this (under about 30 frames a second) steps back down to the first tier.
  VERIFY_MAX_MEDIAN_GAP_MS: 34,
  // A gap longer than this is a stall (hidden tab, a hitch), left out of the median...
  VERIFY_STALL_GAP_MS: 300,
  // ...unless this many pile up in one visible window: a tier that slow steps down.
  VERIFY_MAX_STALLS: 5,
});

/** Rendering. */
export const RENDER = Object.freeze({
  TOUCH_MAX_PIXEL_RATIO: 1.5,
  DESKTOP_MAX_PIXEL_RATIO: 2,
  CLEAR_COLOR: 0x1d1d1f,
  // Spark's anti-alias blur. Its default (pre 0, blur 0.3) drew small splats ~1 dB fainter than the
  // trainer's own renders of the a1 export; the classic 3DGS 0.3 pixel dilation matched them.
  SPLAT_PRE_BLUR_AMOUNT: 0.3,
  SPLAT_BLUR_AMOUNT: 0,
});

/** Overlays: highlight ring, label dots, author volumes. */
export const OVERLAY = Object.freeze({
  RING_COLOR: "#ffd34d",
  RING_SCALE_PER_RADIUS: 2.6,
  RING_FADE_MS: 250,
  LABEL_DOT_COLOR: "#ffffff",
  LABEL_DOT_SCREEN_SIZE: 0.018,
  AUTHOR_VOLUME_COLOR: 0x4dd2ff,
  AUTHOR_VOLUME_OPACITY: 0.7,
  // setSelectedAnchor (author mode): one volume drawn brighter with a translucent fill.
  AUTHOR_SELECTED_COLOR: 0xffd34d,
  AUTHOR_SELECTED_FILL_OPACITY: 0.22,
});

/** Start framing (visitor mode): fit the scene bounds across the uncovered canvas on tall viewports. */
export const FRAMING = Object.freeze({
  // The bounds' half-width must fit inside this fraction of the uncovered half-width (a small margin).
  FILL_FRACTION: 0.94,
  // Vertical field of view never widens past this, however narrow the viewport.
  MAX_FOV_DEG: 115,
});

/** Panels: photo-textured box faces drawn with the splats (panel_layer.js). */
export const PANEL = Object.freeze({
  // Each quad is a grid of this many cells per side, placed bilinearly, so a quad that is not a parallelogram
  // has no crease along one diagonal (two plain triangles would shear the photo differently in each half).
  GRID_SEGMENTS: 8,
  // Every panel sits this far out along its front normal, so leftover splats whose centres lie within it of the
  // removed face are hidden instead of speckling over the photo (a splat is depth-tested at its centre only).
  SURFACE_LIFT_M: 0.003,
  // Anisotropic filtering cap (the device's own maximum is lower on some GPUs); keeps print legible when grazing.
  MAX_ANISOTROPY: 16,
});

/** flyTo (author mode). */
export const FLY = Object.freeze({ DURATION_MS: 380 });
