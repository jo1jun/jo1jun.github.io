// © 2026 Wonjun Jo. All rights reserved. Please do not copy without permission.
// Blue Marble Next Generation, May 2004, supplies the surface. Ten
// EPIC views from DSCOVR on 31 May 2023 supply the clouds. Both maps
// use the same coordinates as the night lights. Antarctic sea ice and
// the cloud cover beyond the southern horizon are estimates. Distances
// are in Earth radii, with x right, y up and z towards the camera.

import { turning } from './turn.js?v=20261230-15';

const SIZE = 2048;                             // of the still, in pixels
const MIDDLE = [1027.76 / SIZE, 1023.82 / SIZE], RADIUS = 766 / SIZE; // of the globe in it
const REACH = .395;                            // half the side of what is drawn, in sides of the still
// Reference meridian and north pole in the camera frame.
const LON = 134.45017, POLE = [-.00684656, .92767763, .37331936];
const PERIOD = 120, CIRCLE = 2 * Math.PI;      // one turn, in seconds and radians
const HIGH = .00235;                           // the highest clouds, 15 km

const CLOUD = 4096, LAND = 4096, GRID = 3840; // widths of the three world maps

const VERTEX = `#version 300 es
void main() { gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4. - 1., 0, 1); }`;

const TOOLS = `#version 300 es
precision highp float;
precision highp sampler2D;
const float HIGH = ${HIGH}, TAU = 6.2831853, PI = 3.14159265;
const vec3 EAST = vec3(.99997277, .00738012, 0.), NORTH = vec3(${POLE}), FRONT = vec3(.00275514, -.3733092, .92770289);
const vec3 MAG = vec3(.06737254, .97002386, .23348374);
float low(float x) { return .5 * (x + sqrt(x * x + .0004)); }    // dusk: light does not end at once
`;

// Each colour channel in one row of the file holds a different latitude.
// Expand it once, before filtering. There is no colour conversion in the map.
const STRIPES = TOOLS + `
uniform sampler2D stripes;
out vec4 color;
float atPoint(ivec2 pt) {
  pt.x = (pt.x + ${GRID}) % ${GRID};
  pt.y = clamp(pt.y, 0, ${GRID/2 - 1});
  vec3 rows = texelFetch(stripes, ivec2(pt.x, pt.y / 3), 0).rgb;
  return rows[pt.y % 3];
}
void main() {
  ivec2 pt = ivec2(gl_FragCoord.xy);
  // A little scatter softens the narrowest sources without moving them.
  ivec2 x = ivec2(1, 0), y = ivec2(0, 1);
  float near = atPoint(pt + x) + atPoint(pt - x) + atPoint(pt + y) + atPoint(pt - y);
  color = vec4(.8 * atPoint(pt) + .05 * near, 0, 0, 1);
}`;

// Upload the surface in bands. Filter pairs in each direction on a phone.
const LAYERS = TOOLS + `
uniform sampler2D sheet;
uniform vec2 band;
out vec4 color;
void main() {
  vec2 uv = (gl_FragCoord.xy - vec2(0., band.x)) * band.y / vec2(textureSize(sheet, 0));
  vec3 base = textureLod(sheet, uv, 0.).rgb;
  // Dither the low bits lost when packing into RGB565, with the interleaved gradient noise of Jorge Jimenez, 2014.
  float d = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))) - .5;
  color = vec4(base + d / vec3(31., 63., 31.), 1.);
}`;

// Magnetic noon is opposite the broad, active part of each oval.
const AURORA = TOOLS + `
uniform vec2 wind;
uniform float time;
vec2 curl(vec2 p, vec2 center, float turns, float decay) {
  vec2 d = p - center;
  d = vec2(.874 * d.x + .27 * d.y, 1.19 * d.y);
  float a = turns * exp(-decay * dot(d, d));
  float c = cos(a), s = sin(a);
  d = mat2(c, s, -s, c) * d;
  d.y /= 1.19;
  return center + vec2((d.x - .27 * d.y) / .874, d.y);
}
vec2 bend(vec2 p, bool undo) {
  float t = time * (TAU / 120.);
  vec2 a = vec2(.21 + .039 * wind.x, .304 + .014 * wind.y);
  vec2 b = vec2(-.32, .152 + .026 * wind.x);
  float i = 3.19 + .71 * sin(3. * t), j = -2.13 + .54 * sin(4. * t);
  if (undo) return curl(curl(p, b, -j, 216.), a, -i, 152.);
  return curl(curl(p, a, i, 152.), b, j, 216.);
}
// Distance to the pole, activity, fine rays and the width of the veil.
vec4 curtain(float a) {
  float t = time * (TAU / 120.);
  float dark = .5 + .5 * cos(a);
  float drift = sin(3. * a + 2. * t) + wind.x;
  float bow = sin(5. * a - t + drift) + .53 * sin(9. * a + 3. * t - .7 * drift);
  float fold = sin(18. * a + 4. * t + 2.3 * bow) + .47 * sin(35. * a - 2. * t + 3. * bow);
  float wave = .51 + .24 * sin(7. * a + 5. * t + 1.8 * drift) + .25 * sin(13. * a - 3. * t + bow);
  float strength = (.49 + .72 * dark) * (.4 + 1.13 * wave);
  float fine = 134. * a + 9. * t + 4.7 * fold + 4. * bow;
  float ray = .735 + .265 * sin(fine) * sin(43. * a - 12. * t + drift);
  float r = .294 + .087 * dark + (.33 + .67 * dark) * (.014 * bow + .006 * fold + .0018 * sin(72. * a - 9. * t + 3.1 * fold));
  return vec4(r, strength, ray, .5 + dark * (.28 + 1.22 * wave));
}
`;

const OVAL = AURORA + `
uniform mat3 back;
uniform vec3 sun;
uniform vec4 view;
uniform float size, exposure, steps;
out vec3 point;
out vec2 local;
out vec4 arc;
out vec3 ribbons;
out float longitude;
out float light;
flat out int layer;
void main() {
  int strip = gl_InstanceID >> 1;
  float side = (gl_InstanceID & 1) == 0 ? 1. : -1.;
  layer = max(0, strip - 4);
  vec3 axis = side * MAG;
  vec3 dusk = normalize(cross(axis, back * sun)), midnight = cross(axis, dusk);
  float a = TAU * float(gl_VertexID >> 1) / steps;
  float v = float(gl_VertexID & 1);
  longitude = a;
  vec2 h = vec2(sin(a), cos(a));
  float height;
  arc = curtain(a);
  float t = time * (TAU / 120.);
  float swell = sin(6. * a + t + 1.16 * sin(3. * a - 2. * t));
  float fold = sin(19. * a - 5. * t + 2.1 * swell);
  float ripple = sin(61. * a + 8. * t + 4. * fold);
  ribbons = vec3(.014 + .01 * swell + .005 * fold, .52 + .27 * fold + .2 * ripple, .51 + .49 * swell);
  if (layer == 0) {
    // A shell through the brightest part of the folds.
    height = .01745;
    float mid = .337 + .043 * h.y;
    float extent = .077 + .058 * smoothstep(.04, .44, h.y);
    local = (mid + extent * (.4 * (float(strip) + v) - .93)) * h;
  } else {
    // The vertical sheets start near 100 km and fade out by 250 km.
    height = .01565 + .0235 * v;
    float r = arc.x + (layer == 2 ? arc.w * ribbons.x : 0.);
    local = bend(r * h, false) * (1. - .008 * v);
    arc.x = v;
  }
  vec3 foot = local.x * dusk + local.y * midnight + sqrt(1. - dot(local, local)) * axis;
  vec3 n = transpose(back) * foot;
  point = (1. + height) * n;
  float night = -dot(n, sun);
  light = exposure * smoothstep(.052, .164, night);
  // Clip sunlit or fully occulted sheets before shading.
  float clip = 1. + max(-.284 - n.z, .047 - night);
  gl_Position = vec4((point.xy * view.zw + view.xy) * (2. / size) - 1., clip, 1.);
}`;

const LIGHTS = AURORA + `
in vec3 point;
in vec2 local;
in vec4 arc;
in vec3 ribbons;
in float longitude;
in float light;
flat in int layer;
out vec4 color;
void main() {
  float pixel = fwidth(arc.x);
  float visible = light;
  if (point.z < 0.) visible *= smoothstep(1., 1.016, dot(point.xy, point.xy));
  vec3 green = vec3(.353, 1., .49);
  vec3 emission;
  if (layer == 0) {
    // Invert the bends so a tight curl cannot make a crease in the veil.
    vec2 p = local;
    vec4 band = arc;
    if (local.y > -.045) {
      p = bend(local, true);
      if (dot(p - local, p - local) > .00000004) band = curtain(atan(p.x, p.y));
    }
    float d = (length(p) - band.x) / band.w + .003 * (ribbons.y - .52);
    float width = .005 + .39 * fwidth(d);
    float line = (.005 / width) * exp2(-d * d / (width * width));
    float rays = .28 + .72 * ribbons.y;
    float haze = exp2(-d * d * (d < 0. ? 3000. : 722.));
    float wisp = d - ribbons.x;
    float threads = (.25 + .35 * ribbons.z) * exp2(-15100. * wisp * wisp)
                  + .17 * exp2(-7400. * (wisp + .028) * (wisp + .028));
    float field = .32 * haze * (.52 + .74 * rays) + threads * rays * min(1., .74 * band.w);
    emission = band.y * (green * line * (.33 + .33 * band.z) + vec3(.21, .84, .509) * field);
    emission *= 1. - smoothstep(.057, .084, abs(d));
  } else {
    float v = arc.x, ray = arc.z;
    float base = smoothstep(0., .048, v) * (1. - smoothstep(.099, .242, pixel));
    // Curtains almost parallel to the ray can cross the same pixel several times.
    float width = fwidth(longitude);
    float line = (layer == 1 ? 1. : .16 + .19 * ribbons.y) / (1. + 109. * max(0., width - .005));
    float glow = exp2(-v * (9.3 - 4.4 * ray));
    float top = exp2(-12. * (v - .48) * (v - .48)) * (1. - v);
    emission = base * line * ray * arc.y * (vec3(.29, 1.19, .508) * glow + vec3(.245, .017, .224) * top);
  }
  color = vec4(emission * visible, 1.);
}`;

// A circumscribed disk leaves only the thin atmosphere beyond the surface.
const DISK = TOOLS + `
uniform mat3 back;
uniform vec3 sun;
uniform vec4 view;
uniform float size;
out vec2 q;
flat out vec3 s;
void main() {
  float a = TAU * (float(gl_VertexID) - 1.) / 48.;
  q = gl_VertexID == 0 ? vec2(0.) : 1.029 * vec2(cos(a), sin(a));
  s = back * sun;
  gl_Position = vec4((q * view.zw + view.xy) * (2. / size) - 1., 0., 1.);
}`;

const GLOBE = TOOLS + `
uniform sampler2D ground, cloud, towns;
in vec2 q;
flat in vec3 s;
uniform mat3 back;           // from the view back to the reference meridian
uniform vec3 sun;            // where it stands, seen from the camera
uniform vec4 view;           // center and radii after rounding each edge to a pixel
uniform vec3 flash;
uniform vec2 wind;
out vec4 color;
vec2 gx, gy;                 // footprint of one pixel on the map
float lit, flank;
uniform float exposure, gain;
// Follow a ray towards the sun through two heights. An average over a
// wider area estimates the altitude without a second cloud texture.
vec4 clouds(vec2 at, vec2 way) {
  float c = textureGrad(cloud, at, gx, gy).r;
  float density = c * c, cover = min(1., density * (1.98 - .82 * density));
  if (lit < -.098) return vec4(0., cover, 0., c);
  vec2 side = (2.6 / ${CLOUD}.) * way / (length(way) + 1e-6);
  float up = textureLod(cloud, at + side, 1.36).r;
  float down = textureLod(cloud, at - side, 1.36).r;
  float body = .45 * c + .275 * (up + down);
  float detail = clamp(c + .39 * (c - body), 0., 1.);
  // Lower cloud shadows stay close. Higher clouds spread a softer shadow.
  float bottom = textureLod(cloud, at + .24 * way, .54).r;
  float top = textureLod(cloud, at + .75 * way, 1.3).r;
  float dark = max(.88 * smoothstep(.07, .55, bottom - .71 * body),
                   smoothstep(.25, .83, top - .52 * body));
  float slope = flank * clamp(down - up, -.32, .32);
  float high = .058 * body;
  float direct = low(lit + high + slope) * smoothstep(-.049, .027, lit + high);
  return vec4(detail * detail * direct, cover, dark, c);
}
// Lift the shadows and the land, and ease off before the brightest cloud turns white.
vec3 film(vec3 x) {
  x = max(vec3(0.), mix(vec3(dot(x, vec3(.2126, .7152, .0722))), x, 1.12));
  return sqrt(1.65 * x / (1. + .52 * x + .14 * x * x));
}
// The two paths through air have different lengths at sunset.
vec3 sunlit(float mu, vec3 g, vec4 c, float south) {
  float h = low(lit);
  float sky = smoothstep(-.19, .08, lit);
  float path = 1. / (mu + .046) + 1. / (h + .070);
  vec3 depth = vec3(.077, .124, .185);
  vec3 trans = exp(-depth * path);
  float phase = 1. - max(sun.z, 0.);
  float full = smoothstep(.34, .99, sun.z);
  float shade = 1. - .71 * c.z;
  vec3 surface = (1. - c.y) * g * (h * shade * (1. + phase * 1.26 + .08 * full));
  vec3 picture = surface * trans * vec3(1.14, 1.24, 1.28);
  float amber = (lit - .021) * 13.;
  float sunset = exp(-amber * amber);
  if (south > .848 && g.g > .018) {
    // Diffuse skylight over the ice outlasts the direct light at sunset.
    float light = (h + .014 * sky) / (h + .343);
    float snow = smoothstep(.018, .145, g.g) * smoothstep(.848, .879, south);
    float dusk = smoothstep(-.052, .042, lit);
    vec3 tint = mix(vec3(1.38, 1.91, 2.88), vec3(2.57, 2.42, 2.29) + sunset * vec3(1.04, -.326, -1.116), dusk);
    float soft = (.992 + .262 * mu) * (1. - c.y) * (1. - .198 * c.z);
    picture = mix(picture, g * tint * (light * soft), snow);
  }
  vec3 direct = mix(trans, vec3(1.), .16 + .38 * c.w);
  vec3 tops = c.x * (1. - .46 * c.z) * direct * vec3(1.158, 1.19, 1.191);
  tops *= 1.052 + phase * (.613 - .20 * h) + .094 * full;
  tops += vec3(.018, .035, .067) * (c.w * c.w * sky * (1. - h));
  tops *= mix(vec3(1.), vec3(1.32, .87, .61), sunset);
  tops += vec3(.049, .018, .003) * sunset * c.w * c.w * shade;
  picture += tops * mix(vec3(1., 1.026, 1.046), vec3(1.), phase);
  // Rayleigh light veils the surface increasingly towards the horizon.
  float slant = 1. - mu, air = h / (h + mu + .041);
  picture += vec3(.099, .145, .197) * (1. - trans) * (air * (1. - .4 * phase - .314 * full));
  picture += vec3(.220, .345, .535) * (slant * slant * slant * slant * h);
  picture += vec3(.0027, .007, .016) * (.27 + c.w * c.w) * sky;
  picture = mix(picture, vec3(.135, .155, .196), .163 * full * slant * slant);
  picture *= mix(vec3(.99, .965, .925), vec3(.985, 1., 1.06), phase) + full * vec3(-.024, .011, .047);
  vec3 day = film(picture) * smoothstep(-.21, -.078, lit);
  return day + .76 * exposure * day * (1. - day);
}
// The red and green parts of the glow drop off closer to the surface.
vec3 limb(float rim, vec2 q, vec3 shown) {
  float height = dot(q, sun.xy);
  float light = sqrt(smoothstep(-.125, .94, height));
  float d = max(0., rim + .0026);
  vec3 sky = vec3(.65, .823, 1.) * exp2(-d * d * vec3(49600., 31800., 20700.));
  vec3 edge = sky * (.019 + .981 * light);
  if (exposure > 0.) {
    float blue = .157 + .127 * light;
    edge = mix(edge, sky * vec3(.36, .57, 1.) * blue, exposure * (1. - smoothstep(-.04, .23, height)));
    shown += vec3(.016, .034, .061) * exposure * exp2(-rim * rim * 2700.);
  }
  shown = mix(shown, edge, smoothstep(-.012, 0., rim));
  if (sun.z > -.996 && abs(height) < .34 && abs(rim) < .03) {
    // Clouds along the tangent soften both ends of the sunset.
    vec3 p = normalize(back * vec3(q, 0.));
    vec2 a = vec2(atan(dot(p, EAST), dot(p, FRONT)), asin(clamp(dot(p, NORTH), -1., 1.)));
    float mist = textureLod(cloud, .5 + a * vec2(1. / TAU, -1. / PI) + vec2(${LON} / 360., 0.), 3.).r;
    float arc = (height - .032) / .112;
    float ember = exp(-arc * arc) * (.605 - .39 * mist) * smoothstep(.03, .51, 1. - sun.z) * smoothstep(-.996, -.76, sun.z);
    float u = (rim + .0018 - .002 * mist) / (.00255 + .00216 * mist);
    shown += ember * vec3(.91, .43, .115) * exp2(-u * u);
    shown += (1. - shown) * ember * vec3(.22, .083, .027) * exp2(-rim * rim * 5400.);
  }
  return shown;
}
void main() {
  float far = length(q);
  vec3 n = vec3(q, sqrt(max(0., 1. - far * far))) / max(far, 1.), p = back * n;
  vec3 px = dFdx(p), py = dFdy(p);
  if (far > 1.026) { color = vec4(0, 0, 0, 1); return; }
  float mu = n.z; lit = dot(n, sun);
  vec3 shown = vec3(1., 2., 4.) / 255.;
  if (far < 1. + 1. / view.z) {
    // The tangent basis also gives continuous texture gradients at the date line.
    vec3 v = vec3(dot(p, EAST), dot(p, NORTH), dot(p, FRONT));
    float line = length(v.xz), r = max(.003, line);
    vec2 a = vec2(atan(v.x, v.z), asin(clamp(v.y, -1., 1.)));
    vec3 east = (v.z * EAST - v.x * FRONT) / r, north = cross(p, east);
    mat3x2 basis = transpose(mat2x3(east / r, north));
    vec2 scale = vec2(1. / TAU, -1. / PI);
    // Meridians converge. Limit filtering across them near a pole so
    // a small footprint in latitude does not pick up a long radial streak.
    float grazing = smoothstep(.91, .999, far);
    vec2 footprint = (.67 + .87 * grazing) * vec2(min(1., 4. * r), 1.);
    vec2 dx = basis * px * footprint, dy = basis * py * footprint;
    vec2 at = .5 + a * scale + vec2(${LON} / 360., 0.);
    gx = dx * scale; gy = dy * scale;
    vec2 rise = vec2(0.);
    if (lit >= -.098) {
      rise = scale * (basis * s) * (HIGH / max(lit, .067));
      flank = (1.04 - .9 * grazing) * sqrt(max(0., 1. - lit * lit));
    }
    // A broad sample lets high cloud move a little faster without
    // pulling apart its fine detail. The wind varies across latitudes.
    float high = smoothstep(.13, .75, textureLod(cloud, at, 4.).r);
    float trade = (abs(a.y) - .784) * 3.37, belt = a.y * 3.02;
    float speed = .017 * (exp(-trade * trade) - .45 * exp(-belt * belt));
    vec2 flow = vec2(speed * (wind.x + .36 * wind.y * v.y), .0046 * v.x * wind.x * (1. - wind.y));
    vec2 d = (a - vec2(-.157627, .3869)) * vec2(.927, 1.);
    float storm = 1. - smoothstep(.087, .16, length(d));
    vec4 c = vec4(0.);
    if (storm < 1.) c = clouds(at - scale * flow * ((.47 + high) * (1. - storm)), rise);
    if (storm > 0.) {
      mat2 turn = mat2(1. - wind.y, -wind.x, wind.x, 1. - wind.y);
      vec2 move = (turn * d - d) * vec2(1.079, 1.);
      vec2 ray = turn * (rise * vec2(.927, -.5));
      c = mix(c, clouds(at + scale * move, ray * vec2(1.079, -2.)), storm);
    }

    // Blue ice and open water reflect different amounts of moonlight.
    vec3 g = vec3(0.);
    float land = 1.;
    if (c.y < 1.) {
      vec3 base = textureGrad(ground, at, gx, gy).rgb;
      g = base * base / 1.52;
      float sea = smoothstep(-.02, .006, g.b - g.r) * (1. - smoothstep(.004, .044, g.r));
      land = 1. - sea;
    }
    if (lit < -.06976) {
      // Clear air reveals lights early in twilight. Overcast holds
      // the last daylight longer and scatters the light from below.
      float thru = 1. - smoothstep(.17, .66, max(c.w, .8 * high));
      float late = smoothstep(.06976, .20791, -lit);
      float light = textureGrad(towns, at, gx, gy).r;
      float spread = textureLod(towns, at, 3.04 - .81 * thru).r;
      if (light + spread > 0.) {
        float last = mix(late, smoothstep(.06976, .098, -lit), .993 * thru * thru);
        float night = last * smoothstep(.02, .55, mu);
        float town = light * (1.54 - .53 * light) * night * thru * thru;
        float halo = spread * night * (.27 + (1. - thru) * (.08 + (.68 - .46 * c.w) * late + 1.15 * thru));
        town += exposure * town * (.682 - .733 * town);
        halo *= 1. + exposure * (.70 - .68 * town);
        vec3 lamps = vec3(1.1, .696, .331) * (town + halo) + vec3(.047, .255, .552) * town * town;
        shown += lamps / (1. + exposure * max(lamps - .62, 0.) * vec3(.55, .386, .29));
      }
      if (flash.z > 0.) {
        vec2 d = (a - flash.xy) * vec2(43., 54.);
        shown += late * vec3(.24, .304, .412) * flash.z * exp(-dot(d, d)) * smoothstep(.14, .77, c.w);
      }
    }
    if (lit < .16) {
      shown += vec3(.068, .095, .135) * c.w * (.22 + .78 * smoothstep(-.36, 0., lit)) * (1. - smoothstep(-.02, .16, lit));
      shown += (1. - c.y) * land * vec3(.011, .014, .017) * smoothstep(.02, .55, mu) * (1. - smoothstep(0., .16, lit));
      if (exposure > 0.) {
        float moon = exposure * (1. - smoothstep(-.18, .025, lit)) * (.67 + .33 * mu);
        vec3 earth = vec3(.005, .009, .022) + land * vec3(.045, .043, .081) * (.43 + 2.68 * sqrt(g.r));
        earth += vec3(.082, .104, .141) * smoothstep(.12, .50, g.g);
        float veil = .43 * c.y + .6 * c.w * c.w;
        veil += .24 * (c.w - .66 * high) * c.y;
        shown += moon * (earth * (1. - c.y) + vec3(.141, .162, .217) * veil);
        // Diffuse green light reflected by snow and cloud.
        float m = dot(p, MAG);
        if (abs(m) > .83 && lit < -.052) {
          float radius = sqrt(max(.0001, 1. - m * m));
          float midnight = (m * dot(s, MAG) - lit) / radius;
          float d = (radius - .337 - .043 * midnight) * 16.;
          float ice = max(c.w, sqrt(g.g));
          shown += vec3(.079, .21, .115) * ice * moon * exp2(-d * d) * (.64 + .36 * midnight);
        }
      }
    }
    if (lit > -.21) {
      shown += sunlit(mu, g, c, -v.y);
    }
  }
  if (far > .97) shown = limb(far - 1., q, shown);
  color = vec4(gain * shown + (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))) - .5) / 255., 1);
}
`;

const times = (a, b) => [0, 3, 6].flatMap(r => [0, 1, 2].map(c => a[r] * b[c] + a[r + 1] * b[c + 3] + a[r + 2] * b[c + 6]));
function around([x, y, z], angle) {            // a turn as a matrix, row by row
  const c = Math.cos(angle), s = Math.sin(angle), k = 1 - c;
  return [k * x * x + c, k * x * y - s * z, k * x * z + s * y, k * x * y + s * z, k * y * y + c, k * y * z - s * x, k * x * z - s * y, k * y * z + s * x, k * z * z + c];
}

// Decode straight from the file, and keep the compressed files for a return trip.
const files = new Map();
// Decode large maps away from the moving disk on the way back to Earth.
if (typeof document === 'undefined') {
  self.onmessage = ({ data }) => createImageBitmap(data).then(p => postMessage(p, [p]), () => postMessage(null));
}
async function readImage(url) {
  if (window.createImageBitmap && window.ImageBitmap?.prototype.close) {
    try {
      if (!files.has(url.href)) {
        const response = await fetch(url);
        if (!response.ok) throw new Error('Missing picture');
        files.set(url.href, await response.blob());
      }
      if (document.querySelector('#beyond.caught') && window.Worker) {
        let reader;
        try {
          reader = new Worker(import.meta.url, { type: 'module' });
          const image = await new Promise(resolve => {
            reader.onmessage = e => resolve(e.data);
            reader.onerror = () => resolve(null);
            reader.postMessage(files.get(url.href));
          });
          if (image) return image;
        } catch {} finally { reader?.terminate(); }
      }
      return await createImageBitmap(files.get(url.href), { premultiplyAlpha: 'premultiply', colorSpaceConversion: 'default' });
    } catch { /* Some browsers can display a WebP but cannot make a bitmap from its bytes. */ }
  }
  const image = new Image();
  image.crossOrigin = 'anonymous';                    // a closed frame has an opaque origin
  image.src = url;
  await image.decode();
  return image;
}

async function prepare(canvas, compact) {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, failIfMajorPerformanceCaveat: true });
  if (!gl) return;
  function free() {
    canvas.width = canvas.height = 0;
    if (!gl.isContextLost()) gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
  let draw;
  try {
    draw = await buildWorld(gl, canvas, compact);
    if (draw) return { draw, free };
  } finally { if (!draw) free(); }
}

async function buildWorld(gl, canvas, compact) {
  // Drawn by the processor this would stutter, and the picture is better. Chrome says
  // so by itself, Firefox only by the name.
  if (/basic render|llvmpipe|swiftshader/i.test(gl.getParameter(gl.RENDERER))) return;
  if (gl.getParameter(gl.MAX_TEXTURE_SIZE) < CLOUD) return;
  const parallel = gl.getExtension('KHR_parallel_shader_compile');
  const rest = time => new Promise(done => setTimeout(done, time));
  // Wait until the graphics chip has done what it was given, without holding up the page.
  async function ready() {
    const mark = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    for (let turn = 0; mark && turn < 500 && !gl.isContextLost(); turn++) {
      await rest(10);
      if (gl.clientWaitSync(mark, 0, 0) !== gl.TIMEOUT_EXPIRED) break;
    }
    gl.deleteSync(mark);
  }
  function build(source, vertex = VERTEX) {
    const program = gl.createProgram();
    for (const [type, text] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, source]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, text);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    const spots = {};
    return { program, at: name => spots[name] ??= gl.getUniformLocation(program, name) };
  }
  const layers = build(LAYERS), unpack = build(STRIPES), globe = build(GLOBE, DISK), lights = build(LIGHTS, OVAL);
  if (!parallel) await ready();
  for (const { program } of [layers, unpack, globe, lights]) {
    while (parallel && !gl.isContextLost() && !gl.getProgramParameter(program, parallel.COMPLETION_STATUS_KHR)) await rest(25);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return;
  }

  function texture(unit, width, height, kind, levels = 1) {
    const made = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, made);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, width === height ? gl.CLAMP_TO_EDGE : gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, levels > 1 ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    gl.texStorage2D(gl.TEXTURE_2D, levels, kind, width, height);
    return made;
  }
  const buffer = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
  function layer(map, pass, width, height) {
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, map, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) return false;
    gl.viewport(0, 0, width, height);
    gl.useProgram(pass.program);
    return true;
  }
  // Only one decoded input and a 2 MiB transfer band are needed at a time.
  async function upload(file, unit, width, height) {
    const image = await readImage(new URL(file, import.meta.url));
    const ground = unit === 2, grey = unit === 3, night = unit === 4;
    const rows = Math.floor(2097152 / (width * 4));
    const scale = ground && compact ? 2 : 1;
    const w = width / scale, h = (night ? 3 : 1) * height / scale;
    let band;
    try {
      if (gl.isContextLost() || image.width !== width || image.height !== height) return false;
      const map = texture(unit, w, h, ground ? gl.RGB565 : gl.R8, 7);
      if (ground) {
        if (!layer(map, layers, w, h)) return false;
        band = texture(0, width, rows, gl.RGBA8);
        gl.uniform1i(layers.at('sheet'), 0);
        gl.enable(gl.SCISSOR_TEST);
      } else if (night) band = texture(0, width, height, gl.RGBA8);
      for (let y = 0; y < height; y += rows) {
        const n = Math.min(rows, height - y);
        gl.pixelStorei(gl.UNPACK_SKIP_ROWS, y);
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, ground ? 0 : y, width, n,
          grey ? gl.RED : gl.RGBA, gl.UNSIGNED_BYTE, image);
        if (ground) {
          gl.uniform2f(layers.at('band'), y / scale, scale);
          gl.scissor(0, y / scale, w, n / scale);
          gl.drawArrays(gl.TRIANGLES, 0, 3);
        }
        if (y + rows < height) await ready();
        if (gl.isContextLost()) return false;
      }
      if (night) {
        if (!layer(map, unpack, w, h)) return false;
        gl.uniform1i(unpack.at('stripes'), 0);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.generateMipmap(gl.TEXTURE_2D);
      await ready();
      return !gl.isContextLost() && gl.getError() === gl.NO_ERROR;
    } finally {
      gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
      gl.disable(gl.SCISSOR_TEST);
      if (band) gl.deleteTexture(band);
      image.close?.();
    }
  }
  if (!await upload('scenes/earth-clear.webp?v=20261229-150', 2, LAND, LAND / 2)) return;
  gl.deleteProgram(layers.program);
  if (!await upload('scenes/earth-epic.webp?v=20261229-150', 3, CLOUD, CLOUD / 2)) return;
  if (!await upload('scenes/earth-night.webp?v=20261229-130', 4, GRID, GRID / 6)) return;
  gl.deleteProgram(unpack.program);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.deleteFramebuffer(buffer);

  const steps = compact ? 352 : 640;
  gl.useProgram(lights.program);
  gl.uniform1f(lights.at('steps'), steps);
  gl.blendFuncSeparate(gl.ONE_MINUS_DST_COLOR, gl.ONE, gl.ZERO, gl.ONE);
  gl.useProgram(globe.program);
  gl.uniform1i(globe.at('ground'), 2);
  gl.uniform1i(globe.at('cloud'), 3);
  gl.uniform1i(globe.at('towns'), 4);
  function smooth(a, b, x) {
    const k = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return k * k * (3 - 2 * k);
  }
  // Six tropical cloud banks in the EPIC mosaic, with the time of each flash.
  const storms = [[.2739, .1743, 6.6], [-.7243, .1072, 23.9], [-2.0283, .1694, 43.1],
    [3.0424, .1628, 66.4], [2.3961, .0499, 86.7], [1.1852, .1137, 105.5]];
  // A hand turns the camera. The sun remains fixed while the Earth spins.
  function draw({ size, view, spin, tilt, noon, time, hand, gain }) {
    if (canvas.width !== size || canvas.height !== size) canvas.width = canvas.height = size;
    gl.viewport(0, 0, size, size);
    let back = times(around([1, 0, 0], tilt + PITCH), around(POLE, START + spin));
    const x = Math.sin(noon) * Math.cos(DECL), z = Math.cos(noon) * Math.cos(DECL);
    const y = .00738012 * x - .3733092 * z + POLE[1] * Math.sin(DECL);
    const depth = .92770289 * z + POLE[2] * Math.sin(DECL);
    let light = [.99997277 * x + .00275514 * z + POLE[0] * Math.sin(DECL),
      y * Math.cos(PITCH) - depth * Math.sin(PITCH), y * Math.sin(PITCH) + depth * Math.cos(PITCH)];
    if (hand) {
      // WebGL reads the rows of this product as columns.
      const camera = [0, 3, 6, 1, 4, 7, 2, 5, 8].map(i => hand[i]);
      back = times(camera, back);
      light = [0, 3, 6].map(i => camera[i] * light[0] + camera[i + 1] * light[1] + camera[i + 2] * light[2]);
    }
    // Lengthen the exposure smoothly on the night side and above the poles.
    const polar = Math.abs(back[6] * POLE[0] + back[7] * POLE[1] + back[8] * POLE[2]);
    const exposure = 1 - smooth(-.91, .312, light[2]) * (1 - .56 * smooth(.62, .99, polar));
    const second = (time % PERIOD + PERIOD) % PERIOD;
    const phase = CIRCLE * second / PERIOD;
    function frame(pass) {
      gl.uniform3f(pass.at('sun'), light[0], light[1], light[2]);
      gl.uniformMatrix3fv(pass.at('back'), false, back);
      gl.uniform4f(pass.at('view'), view[0], view[1], view[2], view[3] ?? view[2]);
      gl.uniform2f(pass.at('wind'), Math.sin(phase), 1 - Math.cos(phase));
      gl.uniform1f(pass.at('exposure'), exposure);
    }
    const storm = storms[Math.min(5, Math.floor((second + 5) / 20))];
    const age = second - storm[2];
    const pulse = Math.abs(age) > .38 ? 0 : Math.exp(-Math.abs(age) * 23) + .31 * Math.exp(-Math.abs(age - .128) * 31);
    gl.uniform3f(globe.at('flash'), storm[0], storm[1], pulse);
    frame(globe);
    gl.uniform1f(globe.at('size'), size);
    gl.uniform1f(globe.at('gain'), gain);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLE_FAN, 0, 50);
    if (exposure > .003) {
      gl.useProgram(lights.program);
      gl.uniform1f(lights.at('size'), size);
      gl.uniform1f(lights.at('time'), second);
      frame(lights);
      gl.enable(gl.BLEND);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 2 * (steps + 1), 14);
      gl.disable(gl.BLEND);
      gl.useProgram(globe.program);
    }
  }
  return draw;
}

const START = .52693, DECL = -.27925, PITCH = -.05096;                // eastern Asia, early evening
const NOON = -1.09076, RATE = CIRCLE / PERIOD;
const ease = (from, to, t) => from + (to - from) * t;

// A hand takes the camera around the Earth, in any direction without an end, over the
// poles as well. The sun stays where it is, so one can also look at the night. On release
// the last of the hand's motion dies away. The turn is a quaternion.
const matrix = ([x, y, z, w]) => [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w), 2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w), 2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)];
const unit = q => { const size = Math.hypot(...q); return q.map(v => v / size); };
// atRest: resolves when the page does not slide. Before that nothing changes in it.
export async function openEarth(section, saved, atRest) {
  const globe = section.querySelector('.globe'), picture = globe.querySelector('img');
  const canvas = document.createElement('canvas');
  canvas.style.animationDuration = '.12s';
  canvas.tabIndex = 0;
  canvas.setAttribute('role', 'application');
  canvas.setAttribute('aria-label', 'Earth. Turn it with the arrow keys.');
  // Measure the layout, independent of the zoom during a return to Earth.
  const ratio = devicePixelRatio || 1;
  const side = (getComputedStyle(picture).objectFit === 'cover' ? Math.max : Math.min)(globe.clientWidth, globe.clientHeight);
  const compact = Math.min(innerWidth, innerHeight) <= 600 ||
    (side > 0 && 2 * REACH * side * ratio * Math.ceil(2 / ratio) <= 720);
  const made = await prepare(canvas, compact);
  if (!made) return;
  await atRest();

  let request = 0, last = 0, drawn = 0, active = false, over = false;
  let clock = 0, x = 0, hand = [0, 0, 0, 1], fastX = 0, fastY = 0;
  if (saved) ({ clock, x, hand, fastX, fastY } = saved);
  let hold = false, pace = 0;                  // the still picture begins to turn softly
  let size, view, radius, dense;
  let fine = 1, gaps = [], before = 0;         // share of the pixels drawn
  // On the way here and back to the homepage Earth is small. less: how many times fewer pixels per side the canvas
  // has then. gain: how much brighter it is. rich: pixels of the full canvas for each pixel of the screen.
  let coming = false, going = false, less = 1, gain = 1, rich = 1;

  // Round both edges like a replaced image, including a cropped portrait.
  const zoomed = () => window.visualViewport?.scale > 1.1 ? 2 : 1;
  function fit() {
    const ratio = devicePixelRatio || 1, { width, height, marginLeft } = getComputedStyle(globe);
    const w = parseFloat(width) * ratio, h = parseFloat(height) * ratio, start = parseFloat(marginLeft) * ratio;
    const side = (getComputedStyle(picture).objectFit === 'cover' ? Math.max : Math.min)(w, h);
    const x0 = Math.round(start + (w - side) / 2), x1 = Math.round(start + (w + side) / 2);
    const y0 = Math.round((h - side) / 2), y1 = Math.round((h + side) / 2);
    // Snap the canvas box to whole CSS pixels at integer densities. The
    // projection carries the fraction so the sphere itself does not move.
    const wide = 2 * Math.ceil(REACH * side), step = Number.isInteger(ratio) ? ratio : 1;
    const snap = n => step * Math.round(n / step);
    const span = snap(wide), left = snap((x0 + x1 - span) / 2), top = snap((y0 + y1 - span) / 2);
    canvas.style.left = (left - start) / ratio + 'px';
    canvas.style.top = top / ratio + 'px';
    canvas.style.width = canvas.style.height = span / ratio + 'px';
    // Supersample small screens. At full size the cloud
    // map already supplies close to one texel per pixel at the equator.
    dense = ratio * zoomed();
    const all = Math.min(wide * Math.max(Math.ceil(2 / ratio), zoomed()), 1388);
    rich = all / span;
    size = Math.round(all * fine / less);
    const k = size / span;
    view = [(x0 + MIDDLE[0] * (x1 - x0) - left) * k, size - (y0 + MIDDLE[1] * (y1 - y0) - top) * k, RADIUS * (x1 - x0) * k, RADIUS * (y1 - y0) * k];
    radius = RADIUS * side / ratio;
  }
  // The smaller it is, the brighter, like a light far away.
  function approach() {
    const share = Math.min(1, new DOMMatrix(getComputedStyle(globe).transform).a), was = less;
    coming = share < 1;
    if (coming) going = false;
    less = coming ? 2 ** Math.max(0, Math.min(5, Math.floor(8 * Math.log2(rich / share / 1.8)) / 8)) : 1;    // small steps, so it stays equally sharp
    gain = coming ? 1 + 4.6 / radius * (1 / Math.max(share, .005) - 1) : 1;
    if (less !== was) fit();
  }
  function paint() {
    if (coming || going) approach();
    if (dense !== (devicePixelRatio || 1) * zoomed()) fit();
    made.draw({ size, view, spin: x, tilt: 0, noon: NOON, time: clock, hand: matrix(hand), gain });
  }

  function wake() {
    if (request || !active || document.hidden) return;
    last = drawn = performance.now();
    gaps = [];
    request = requestAnimationFrame(frame);
  }
  function rest() {
    cancelAnimationFrame(request);
    request = 0;
  }
  function visible() {
    if (document.hidden) { cancel(); rest(); }
    else wake();
  }
  document.addEventListener('visibilitychange', visible);
  function frame(now) {
    request = requestAnimationFrame(frame);
    const step = Math.min(.05, Math.max(0, now - last) / 1000);
    last = now;
    clock = (clock + step) % PERIOD;
    if (!hold) {
      const drag = Math.exp(-5.2 * step), coast = (1 - drag) / 5.2;
      pace += (1 - pace) * (1 - Math.exp(-2.2 * step));
      x += RATE * pace * step;
      if (fastX || fastY) turn(fastX * coast, fastY * coast);
      fastX *= drag;
      fastY *= drag;
      x %= CIRCLE;
    }
    if (now - drawn < 12) return;
    if (less > 1) gaps = [];                   // it costs little while it is small
    gaps.push(now - drawn);
    drawn = now;
    // A machine that cannot keep up gets fewer pixels, as long as that helps, and in the end the picture.
    if (gaps.length === 20) {
      const middle = gaps.sort((a, b) => a - b)[10];
      gaps = [];
      if (before && before < Infinity) {
        const helped = middle < before * .93;
        before = helped ? 0 : Infinity;
        if (!helped) fine = Math.min(1, fine / .8);
      }
      if (middle > 110) return stop(true);
      if (middle > 21 && !before && fine > .5) {
        before = middle;
        fine *= .8;
      }
      fit();
    }
    paint();
  }

  // The place under the hand goes along with it, by angles to the right and down.
  function turn(right, down) {
    const angle = Math.hypot(right, down) / 2, k = angle < 1e-6 ? -.5 : -.5 * Math.sin(angle) / angle;
    const [a, b, c, w] = hand, u = k * down, v = k * right, m = Math.cos(angle);
    hand = unit([w * u + a * m - c * v, w * v + b * m + c * u, a * v - b * u + c * m, w * m - a * u - b * v]);
  }
  const end = new AbortController(), cancel = turning(globe, end.signal, e => {
    if (e.target !== canvas) return false;
    fastX = fastY = 0;
    return true;
  }, () => { hold = true; }, (last, dx, dy, time) => {
    const passed = Math.max(1, time - last.time) / 1000, right = 1.3 * dx / radius, down = 1.3 * dy / radius;
    fastX = ease(fastX, right / passed, .4);
    fastY = ease(fastY, down / passed, .4);
    turn(right, down);
  }, (last, event) => {
    const k = !event || event.timeStamp - last.time > 90 ? 0 : Math.min(1, 2.5 / (Math.hypot(fastX, fastY) || 1));
    fastX *= k;
    fastY *= k;
    hold = false;
  });

  // After a mouse has turned it, the keys belong to the page again.
  globe.addEventListener('pointerup', () => canvas.blur(), { signal: end.signal });
  // One stroke of an arrow key is an eighteenth of a half turn, and a held one goes on.
  canvas.addEventListener('keydown', event => {
    const [right, down] = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key] ?? [];
    if (right === undefined || hold || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    fastX = fastY = 0;
    turn(right * Math.PI / 18, down * Math.PI / 18);
    wake();
  }, { signal: end.signal });

  const scene = {
    show() {
      active = coming = true;
      pace = 0;
      wake();
    },
    leave() { going = true; },
    hide() {
      active = false;
      cancel();
      rest();
    },
    close() {
      stop();
      // Closed while it is seen, it goes on from here. Otherwise it starts again
      // on the same side as the waiting still.
      if (section.classList.contains('here')) return { clock, x, hand, fastX, fastY };
    }
  };
  const watch = new ResizeObserver(() => { fit(); if (active && !document.hidden) paint(); });
  function stop(gently) {
    if (over) return;
    over = true;
    document.removeEventListener('visibilitychange', visible);
    watch.disconnect();
    end.abort();
    rest();
    scene.show = () => {};
    const gone = () => {
      canvas.remove();
      globe.classList.remove('live');
      made.free();
    };
    if (gently === true) canvas.animate({ opacity: 0 }, 800).onfinish = gone;
    else gone();
  }
  canvas.addEventListener('webglcontextlost', stop, { once: true });
  fit();
  paint();
  globe.append(canvas);
  globe.classList.add('live');
  watch.observe(globe);
  return scene;
}
