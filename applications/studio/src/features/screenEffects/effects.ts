// The ready-made effects a Camera 2D's Post-Processing section adds: Screen materials written out in full, so the one
// that lands in the project is an ordinary material to read, change and tune. Data only (no engine import), so the
// tests and the picture harness read the same table Studio does.
//
// What every one of them keeps to:
//  - the incoming alpha goes out unchanged: it is the bloom mask;
//  - a colour is judged as it is SEEN (toSrgb of what the exposure shows) and put back linear, so a palette's colour
//    comes out exactly;
//  - patterns are counted in `u_resolution`, which is the art's size for a pass that runs at Art pixels;
//  - positions come from screenUV(), whose (0,0) is the bottom left on every backend.

/** What a uniform of an effect is: its type, its value, and what it does (written above the source as a comment). */
export interface EffectUniform {
  name: string
  type: 'float' | 'int' | 'bool' | 'vec2' | 'vec3' | 'sampler2D'
  value: number | boolean | number[] | null
  about: string
}

export type EffectGroup = 'Retro screens' | 'Limited colours' | 'Screen motion'

export interface ScreenEffect {
  /** What an agent's tools name it by. */
  id: string
  label: string
  group: EffectGroup
  description: string
  /** Where it runs unless you say otherwise: on the art's own pixels, or on the screen's (PostChainEntry.resolution). */
  resolution: 'art' | 'screen'
  uniforms: EffectUniform[]
  /** The uniform counting the picture's rows, set to the camera's reference height when it is added. */
  rows?: string
  body: string
}

/** The colour on screen, 0..1, and back to what the chain carries. */
const SEEN = `vec3 seen(vec3 hdr) { return toSrgb(clamp(hdr * u_exposure, 0.0, 1.0)); }
vec3 unseen(vec3 shown) { return toLinear(shown) / max(u_exposure, 1e-6); }
`

/** An ordered threshold, 0..1, for a pixel: a 2, 4 or 8 pixel square that fills in evenly as a shade grows. */
const THRESHOLD = `// How soon this pixel turns on as a shade grows, 0..1: an ordered square of 2, 4 or 8 pixels.
float threshold(vec2 pixel, int size) {
    int x = int(mod(pixel.x, 8.0));
    int y = int(mod(pixel.y, 8.0));
    int steps = size >= 8 ? 3 : (size >= 4 ? 2 : 1);
    int value = 0;
    int cells = 1;
    for (int i = 0; i < 3; i++) {
        if (i >= steps) break;
        value = value * 4 + ((x ^ y) & 1) * 2 + (y & 1);
        x = x >> 1;
        y = y >> 1;
        cells = cells * 4;
    }
    return (float(value) + 0.5) / float(cells);
}
`

/** The screen pixels one of `u_<rows>` rows is high: a whole number, as the art's own pixels are, so neither drifts. */
const ROW_HEIGHT = (rows: string) => `// A row is a whole number of screen pixels, as a pixel of the art is, so the two never drift apart.
float rowHeight() { return max(1.0, floor(u_resolution.y / max(u_${rows}, 1.0) + 0.01)); }
`

const PALETTE = ['#1c1626', '#3a2b4d', '#2f5068', '#5f8f7c', '#7a4460', '#bd5f58', '#e59d5f', '#f5dc95']
const rgb = (hex: string) => [1, 3, 5].map(i => Math.round(parseInt(hex.slice(i, i + 2), 16) / 255 * 1e4) / 1e4)

export const SCREEN_EFFECTS: readonly ScreenEffect[] = [
  {
    id: 'crt', label: 'CRT', group: 'Retro screens', resolution: 'screen', rows: 'lines',
    description: 'An old television: curved glass, scanlines, a red, green and blue mask, and darker corners.',
    uniforms: [
      { name: 'curvature', type: 'float', value: 0.08, about: 'how far the glass bulges; 0 is flat' },
      { name: 'lines', type: 'float', value: 270, about: 'scanlines down the picture, near enough: each is a whole number of screen pixels. One per row of art looks right' },
      { name: 'scanlines', type: 'float', value: 0.35, about: 'how dark the gaps between the lines are, 0..1' },
      { name: 'mask', type: 'float', value: 0.2, about: 'how strong the red, green and blue stripes are, 0..1' },
      { name: 'corners', type: 'float', value: 0.35, about: 'how dark the corners are, 0..1' },
      { name: 'brightness', type: 'float', value: 1.25, about: 'makes up for the light the lines and the mask take' },
    ],
    body: `${ROW_HEIGHT('lines')}
vec4 fragment() {
    // Bend the picture as the glass does: the further along one side, the more the other is pushed out.
    vec2 glass = fragTexCoord * 2.0 - 1.0;
    glass += glass * (glass.yx * glass.yx) * u_curvature;
    vec2 uv = glass * 0.5 + 0.5;
    vec4 source = texture(u_screenTexture, clamp(uv, 0.0, 1.0));

    // The gaps between the lines, left out where a line is too thin on this screen to show one.
    float height = rowHeight();
    float room = smoothstep(1.5, 3.0, height);
    float line = sin(PI * uv.y * u_resolution.y / height);
    float light = 1.0 - u_scanlines * room * (1.0 - line * line);

    // One stripe a screen pixel wide of each colour in turn.
    float stripe = mod(floor(fragTexCoord.x * u_resolution.x), 3.0);
    vec3 phosphor = vec3(1.0 - u_mask);
    if (stripe < 0.5) phosphor.r = 1.0;
    else if (stripe < 1.5) phosphor.g = 1.0;
    else phosphor.b = 1.0;

    float corner = 1.0 - u_corners * smoothstep(0.5, 1.6, dot(glass, glass) * 0.8);
    // Past the edge of the glass there is only the case.
    vec2 inside = smoothstep(vec2(1.0), vec2(0.995), abs(glass));
    float edge = inside.x * inside.y;
    return vec4(source.rgb * phosphor * light * corner * u_brightness * edge, source.a * edge);
}`,
  },
  {
    id: 'scanlines', label: 'Scanlines', group: 'Retro screens', resolution: 'screen', rows: 'lines',
    description: 'Dark lines across the picture, still or rolling.',
    uniforms: [
      { name: 'lines', type: 'float', value: 270, about: 'lines down the picture, near enough: each is a whole number of screen pixels' },
      { name: 'strength', type: 'float', value: 0.3, about: 'how dark they are, 0..1' },
      { name: 'speed', type: 'float', value: 0, about: 'lines a second they roll up by' },
    ],
    body: `${ROW_HEIGHT('lines')}
vec4 fragment() {
    vec4 source = texture(u_screenTexture, fragTexCoord);
    float height = rowHeight();
    // Left out where a line is too thin on this screen to show.
    float room = smoothstep(1.5, 3.0, height);
    float line = sin(PI * (screenUV().y * u_resolution.y / height - u_time * u_speed));
    return vec4(source.rgb * (1.0 - u_strength * room * (1.0 - line * line)), source.a);
}`,
  },
  {
    id: 'lcd', label: 'LCD', group: 'Retro screens', resolution: 'screen', rows: 'rows',
    description: 'A handheld\u2019s screen: a fine grid between the pixels, in two shades of one colour.',
    uniforms: [
      { name: 'rows', type: 'float', value: 270, about: 'pixels down the screen, near enough: each is a whole number of screen pixels. One per row of art looks right' },
      { name: 'grid', type: 'float', value: 0.3, about: 'how dark the gaps between them are, 0..1' },
      { name: 'tint', type: 'float', value: 1, about: 'how far the picture goes to the two shades, 0..1' },
      { name: 'dark', type: 'vec3', value: [0.11, 0.2, 0.15], about: 'the darkest shade' },
      { name: 'light', type: 'vec3', value: [0.74, 0.81, 0.5], about: 'the lightest shade' },
      { name: 'contrast', type: 'float', value: 1.1, about: '1 leaves the picture as it is' },
    ],
    body: `${SEEN}
${ROW_HEIGHT('rows')}
vec4 fragment() {
    vec4 source = texture(u_screenTexture, fragTexCoord);
    vec3 color = clamp((seen(source.rgb) - 0.5) * u_contrast + 0.5, 0.0, 1.0);
    float shade = dot(color, vec3(0.299, 0.587, 0.114));
    color = mix(color, mix(u_dark, u_light, shade), u_tint);

    // The gaps, a screen pixel wide at least, left out where the pixels are too small to have any.
    float size = rowHeight();
    vec2 cell = fract(screenUV() * u_resolution / size);
    float gap = max(0.12, 1.0 / size);
    float line = max(step(1.0 - gap, cell.x), step(1.0 - gap, cell.y));
    color = mix(color, color * (1.0 - u_grid), line * smoothstep(2.0, 3.0, size));
    return vec4(unseen(color), source.a);
}`,
  },
  {
    id: 'palette', label: 'Palette', group: 'Limited colours', resolution: 'art',
    description: 'Every pixel in the nearest of up to 8 colours, or of a palette texture\u2019s first row.',
    uniforms: [
      { name: 'count', type: 'int', value: 8, about: 'how many of the colours below are used, 1..8' },
      ...PALETTE.map((hex, i): EffectUniform => ({ name: `color${i + 1}`, type: 'vec3', value: rgb(hex), about: `colour ${i + 1}` })),
      { name: 'dither', type: 'float', value: 0.25, about: 'mixes neighbouring colours in a pattern where a shade falls between them, 0..1' },
      { name: 'fromTexture', type: 'bool', value: false, about: 'take the colours from the texture below instead' },
      { name: 'colors', type: 'sampler2D', value: null, about: 'the palette: one colour a pixel along its first row, at most 64' },
    ],
    body: `${SEEN}
${THRESHOLD}
// How different two colours look, as far as choosing between them goes.
float apart(vec3 a, vec3 b) { vec3 d = a - b; return dot(d * d, vec3(0.3, 0.55, 0.15)); }

vec3 chosen(int i) {
    if (u_fromTexture) return texelFetch(u_colors, ivec2(i, 0), 0).rgb;
    if (i == 0) return u_color1;
    if (i == 1) return u_color2;
    if (i == 2) return u_color3;
    if (i == 3) return u_color4;
    if (i == 4) return u_color5;
    if (i == 5) return u_color6;
    if (i == 6) return u_color7;
    return u_color8;
}

vec4 fragment() {
    vec4 source = texture(u_screenTexture, fragTexCoord);
    vec3 color = seen(source.rgb);
    color += (threshold(floor(screenUV() * u_resolution), 4) - 0.5) * u_dither * 0.5;

    int count = u_fromTexture ? clamp(textureSize(u_colors, 0).x, 1, 64) : clamp(u_count, 1, 8);
    vec3 nearest = chosen(0);
    float best = apart(color, nearest);
    for (int i = 1; i < 64; i++) {
        if (i >= count) break;
        vec3 candidate = chosen(i);
        float distance_ = apart(color, candidate);
        if (distance_ < best) { best = distance_; nearest = candidate; }
    }
    return vec4(unseen(nearest), source.a);
}`,
  },
  {
    id: 'dither', label: 'Dither', group: 'Limited colours', resolution: 'art',
    description: 'A few levels of each colour, with the shades between them drawn as a pattern of dots.',
    uniforms: [
      { name: 'levels', type: 'int', value: 4, about: 'levels of red, green and blue, 2 or more' },
      { name: 'pattern', type: 'int', value: 4, about: 'the pattern\u2019s size in pixels: 2, 4 or 8' },
      { name: 'amount', type: 'float', value: 1, about: '0 is plain bands, 1 the full pattern' },
    ],
    body: `${SEEN}
${THRESHOLD}
vec4 fragment() {
    vec4 source = texture(u_screenTexture, fragTexCoord);
    float steps = float(max(u_levels, 2) - 1);
    float on = mix(0.5, threshold(floor(screenUV() * u_resolution), u_pattern), u_amount);
    vec3 color = floor(seen(source.rgb) * steps + on) / steps;
    return vec4(unseen(clamp(color, 0.0, 1.0)), source.a);
}`,
  },
  {
    id: 'posterize', label: 'Posterize', group: 'Limited colours', resolution: 'art',
    description: 'A few flat levels of each colour, with no pattern between them.',
    uniforms: [
      { name: 'levels', type: 'int', value: 5, about: 'levels of red, green and blue, 2 or more' },
      { name: 'amount', type: 'float', value: 1, about: 'how much of it shows, 0..1' },
    ],
    body: `${SEEN}
vec4 fragment() {
    vec4 source = texture(u_screenTexture, fragTexCoord);
    vec3 color = seen(source.rgb);
    float steps = float(max(u_levels, 2) - 1);
    return vec4(unseen(mix(color, floor(color * steps + 0.5) / steps, u_amount)), source.a);
}`,
  },
  {
    id: 'heatHaze', label: 'Heat Haze', group: 'Screen motion', resolution: 'art',
    description: 'The air shimmering over a desert or a fire, between two heights of the screen.',
    uniforms: [
      { name: 'strength', type: 'float', value: 1.5, about: 'how far it pushes the picture sideways, in pixels' },
      { name: 'scale', type: 'float', value: 24, about: 'the size of its waves, in pixels' },
      { name: 'speed', type: 'float', value: 1.5, about: 'how fast they rise' },
      { name: 'bottom', type: 'float', value: 0, about: 'where it is strongest: 0 is the bottom of the screen, 1 the top' },
      { name: 'top', type: 'float', value: 0.7, about: 'where it has faded out' },
    ],
    body: `vec4 fragment() {
    vec2 at = screenUV();
    vec2 pixel = at * u_resolution;
    float wave = 2.0 * PI / max(u_scale, 1.0);
    float rise = u_time * u_speed;
    float push = sin(pixel.y * wave - rise * 3.0) * 0.6
               + sin(pixel.y * wave * 2.3 + pixel.x * wave * 0.4 - rise * 5.0) * 0.4;
    float span = u_top - u_bottom;
    float fade = 1.0 - clamp((at.y - u_bottom) / (abs(span) < 1e-4 ? 1e-4 : span), 0.0, 1.0);
    vec2 uv = fragTexCoord + vec2(push * u_strength * fade / u_resolution.x, 0.0);
    return texture(u_screenTexture, clamp(uv, 0.0, 1.0));
}`,
  },
  {
    id: 'underwater', label: 'Underwater', group: 'Screen motion', resolution: 'art',
    description: 'The picture swaying in a tinted light that fades with depth.',
    uniforms: [
      { name: 'wave', type: 'float', value: 1.5, about: 'how far it sways, in pixels' },
      { name: 'scale', type: 'float', value: 40, about: 'the size of its waves, in pixels' },
      { name: 'speed', type: 'float', value: 1, about: 'how fast it sways' },
      { name: 'tint', type: 'vec3', value: [0.45, 0.8, 0.95], about: 'the water\u2019s colour' },
      { name: 'amount', type: 'float', value: 0.8, about: 'how much of the tint shows, 0..1' },
      { name: 'darkening', type: 'float', value: 0.4, about: 'how dark the bottom of the screen is, 0..1' },
    ],
    body: `${SEEN}
vec4 fragment() {
    vec2 at = screenUV();
    vec2 pixel = at * u_resolution;
    float turn = 2.0 * PI / max(u_scale, 1.0);
    vec2 sway = vec2(sin(pixel.y * turn + u_time * u_speed * 1.7), sin(pixel.x * turn * 0.7 + u_time * u_speed * 1.1) * 0.5);
    vec4 source = texture(u_screenTexture, clamp(fragTexCoord + sway * u_wave / u_resolution, 0.0, 1.0));
    vec3 color = seen(source.rgb);
    color = mix(color, color * u_tint, u_amount) * (1.0 - u_darkening * (1.0 - at.y));
    return vec4(unseen(color), source.a);
}`,
  },
  {
    id: 'shockwave', label: 'Shockwave', group: 'Screen motion', resolution: 'art',
    description: 'A ring that spreads from a point of the world and bends what it passes over.',
    uniforms: [
      { name: 'center', type: 'vec2', value: [0, 0], about: 'where it starts, in the world' },
      { name: 'progress', type: 'float', value: 0, about: 'how far it has spread: 0 not yet, 1 gone. What a script moves' },
      { name: 'repeat', type: 'float', value: 2, about: 'seconds between waves it plays by itself; 0 leaves it to progress' },
      { name: 'radius', type: 'float', value: 8, about: 'how far it reaches, in world units' },
      { name: 'width', type: 'float', value: 1.5, about: 'how wide the ring is, in world units' },
      { name: 'strength', type: 'float', value: 0.6, about: 'how far it pushes the picture, in world units' },
    ],
    body: `vec4 fragment() {
    float progress = u_repeat > 0.0 ? fract(u_time / u_repeat) : clamp(u_progress, 0.0, 1.0);

    // This pixel in the world, and how far one step across and up the picture goes there.
    vec2 here = reconstructWorldPos(fragTexCoord, 0.5).xy;
    vec2 across = reconstructWorldPos(fragTexCoord + vec2(1.0, 0.0), 0.5).xy - here;
    vec2 up = reconstructWorldPos(fragTexCoord + vec2(0.0, 1.0), 0.5).xy - here;

    vec2 away = here - u_center;
    float reach = length(away);
    float ring = (reach - progress * u_radius) / max(u_width, 1e-3);
    float push = u_strength * exp(-ring * ring * 4.0) * (1.0 - progress) * smoothstep(0.0, 0.05, progress);
    vec2 moved = -away / max(reach, 1e-4) * push;

    // The same move on the picture.
    float area = across.x * up.y - across.y * up.x;
    vec2 uv = fragTexCoord + vec2(moved.x * up.y - moved.y * up.x, across.x * moved.y - across.y * moved.x)
        / (abs(area) < 1e-9 ? 1e-9 : area);
    return texture(u_screenTexture, clamp(uv, 0.0, 1.0));
}`,
  },
  {
    id: 'glitch', label: 'Glitch', group: 'Screen motion', resolution: 'art',
    description: 'A signal breaking up: rows thrown sideways and the colours pulled apart, in bursts.',
    uniforms: [
      { name: 'amount', type: 'float', value: 0.35, about: 'how often and how much of the picture breaks, 0..1; 0 is none' },
      { name: 'block', type: 'float', value: 12, about: 'the height of a thrown row, in pixels' },
      { name: 'shift', type: 'float', value: 24, about: 'how far a row is thrown at most, in pixels' },
      { name: 'split', type: 'float', value: 2, about: 'how far red and blue part, in pixels' },
      { name: 'speed', type: 'float', value: 10, about: 'how many times a second it changes' },
    ],
    body: `float noise(vec2 at) { return fract(sin(dot(at, vec2(12.9898, 78.233))) * 43758.547); }

vec4 fragment() {
    float tick = mod(floor(u_time * u_speed), 1024.0);
    float row = floor(screenUV().y * u_resolution.y / max(u_block, 1.0));
    float burst = step(noise(vec2(tick, 3.0)), u_amount);
    float thrown = step(noise(vec2(row, tick)), u_amount * 0.6) * burst;
    float move = (noise(vec2(tick, row + 17.0)) * 2.0 - 1.0) * u_shift * thrown;
    vec2 uv = fragTexCoord + vec2(move / u_resolution.x, 0.0);
    vec2 part = vec2(u_split * burst / u_resolution.x, 0.0);
    vec4 source = texture(u_screenTexture, clamp(uv, 0.0, 1.0));
    float red = texture(u_screenTexture, clamp(uv + part, 0.0, 1.0)).r;
    float blue = texture(u_screenTexture, clamp(uv - part, 0.0, 1.0)).b;
    return vec4(red, source.g, blue, source.a);
}`,
  },
]

export const EFFECT_GROUPS: readonly EffectGroup[] = ['Retro screens', 'Limited colours', 'Screen motion']

export function screenEffect(id: string): ScreenEffect | undefined {
  return SCREEN_EFFECTS.find(e => e.id === id)
}

/** The effect's GLSL as it goes into a material: what it is, what each value does, and its code. */
export function effectSource(effect: ScreenEffect): string {
  const wide = Math.max(...effect.uniforms.map(u => u.name.length)) + 2
  return [
    `// ${effect.label}. ${effect.description}`,
    '//',
    ...effect.uniforms.map(u => `//   ${`u_${u.name}`.padEnd(wide)}  ${u.about}`),
    '',
    effect.body,
  ].join('\n').replace(/\n{3,}/g, '\n\n')
}

/** The effect as `compileShader` takes it. `rows`: the camera's reference height, for the effects that count rows. */
export function effectShader(effect: ScreenEffect, rows?: number): { mode: 'screen'; source: string; uniforms: { name: string; type: string; value?: unknown }[] } {
  return {
    mode: 'screen',
    source: effectSource(effect),
    uniforms: effect.uniforms.map(u => ({
      name: u.name, type: u.type,
      ...(u.type === 'sampler2D' ? {} : { value: effect.rows === u.name && rows && rows > 0 ? Math.round(rows) : Array.isArray(u.value) ? [...u.value] : u.value }),
    })),
  }
}
