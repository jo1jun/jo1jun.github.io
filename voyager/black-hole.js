// © 2026 Wonjun Jo. All rights reserved. Please do not copy without permission.
// Material by others belongs to its owners and keeps its own terms.
import { turning } from './turn.js?v=20261230-15';
// A black hole drawn live. Every pixel follows its ray of light around the hole
// and through the glowing gas, so the picture is right from any side. The look
// and the first view follow the ray tracing model (James, von
// Tunzelmann, Franklin and Thorne, 2015). Lengths are in units of the hole's mass.
// The disk lies across the third axis.

/*
Parts by others

hash() is hash13 from "Hash without Sine", https://www.shadertoy.com/view/4djSRW
Copyright (c)2014 David Hoskins.

lean() and dice() hold pcg2d and pcg3d from "Hash Functions for GPU Rendering",
https://github.com/markjarzynski/PCG3D
Copyright 2020 Mark Jarzynski & Marc Olano

noise() follows "Gradient noise derivatives" by Inigo Quilez,
https://iquilezles.org/articles/gradientnoise/

smoothly() uses the method of Christian Sigg and Markus Hadwiger,
"Fast Third-Order Texture Filtering", GPU Gems 2, chapter 20.

The note in index.html is adapted from "music" in Feather,
https://github.com/feathericons/feather
Copyright (c) 2013-2023 Cole Bemis

The MIT License, for all of these but smoothly():

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/

const COLUMNS = 192, ROWS = 256;
const ARC = Math.PI * 2.5 / (COLUMNS - 1);
const CRITICAL = 3 * Math.sqrt(3); // light passing closer than this falls in
const FINE = 0.002;
const SPIN = 1.2; // how far spin moves the shadow sideways, for a spin of 0.6
const HOME = { azimuth: 0, elevation: .06, distance: 74.1 };
const LINGER = 26, DROP = 3.1, INSIDE = 3.2 / HOME.distance;   // seconds until one has fallen in, left alone or at will
const STILL = 40, FLOW = 3; // gas time in the photograph, and its rate in motion
const INNER = 4.4; // where the disk begins

// Light around a hole without spin stays in a plane. For one camera distance, a
// table holds how far each ray strays from a straight line, by the angle it has
// gone around the hole. The effect of spin on the shape is added in the shader.
const COS = [], SIN = []; // of every half step around the hole
for (let i = 0; i <= COLUMNS * 2; i++) { COS.push(Math.cos(i * ARC / 2)); SIN.push(Math.sin(i * ARC / 2)); }
function bendLight(table, distance, reach) {
  const start = 1 / distance;
  const inside = Math.log1p(CRITICAL / FINE), outside = Math.log1p(reach / FINE);
  for (let row = 0; row < ROWS * 2; row++) {
    const out = row >= ROWS;
    const s = out ? (row - ROWS) / (ROWS - 1) : 1 - row / (ROWS - 1);
    const gap = FINE * Math.expm1(s * (out ? outside : inside));
    const b = Math.max(1e-3, CRITICAL + (out ? gap : -gap));
    const aim = Math.sqrt(Math.max(0, 1 / (b * b) - start * start * (1 - 2 * start)));
    let bend = 0, slope = 0, before = start, leaves = -1;
    const pull = (half, bent) => {
      const u = start * COS[half] + aim * SIN[half] + bent;
      return 3 * u * u - bent;
    };
    for (let column = 0; column < COLUMNS; column++) {
      const angle = column * ARC, at = (row * COLUMNS + column) * 2;
      const u = start * COS[2 * column] + aim * SIN[2 * column] + bend;
      if (leaves < 0 && column && before > 0 && u <= 0) leaves = angle - ARC * u / (u - before);
      before = u;
      table[at] = bend;
      table[at + 1] = slope;
      if (bend > 3) { slope = 0; continue; }
      const k1 = pull(2 * column, bend), s1 = slope;
      const k2 = pull(2 * column + 1, bend + ARC / 2 * s1), s2 = slope + ARC / 2 * k1;
      const k3 = pull(2 * column + 1, bend + ARC / 2 * s2), s3 = slope + ARC / 2 * k2;
      const k4 = pull(2 * column + 2, bend + ARC * s3), s4 = slope + ARC * k3;
      bend = Math.min(4, bend + ARC / 6 * (s1 + 2 * s2 + 2 * s3 + s4));
      slope = Math.min(200, slope + ARC / 6 * (k1 + 2 * k2 + 2 * k3 + k4));
    }
    // The two disk crossings need at most one turn. Store escape in the last column.
    table[((row + 1) * COLUMNS - 1) * 2] = leaves;
  }
}

const VERTEX = `#version 300 es
void main() { gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4. - 1., 0, 1); }`;

// The gas. Its density lies in a map: around the hole from left to right, outward from
// bottom to top, three sheets of gas as three colours. The map is made by a small
// simulation, run backwards: from every place in it the gas is followed back in time
// through turbulence and through a disk whose inner parts turn faster, and all matter that
// came in on that way is added up. That alone gives threads, bundles, gaps and torn edges.
const DISK = `
const float TAU = 6.2831853, INNER = ${INNER.toFixed(1)}, OUTER = 26.55;
float row(float r) { return (sqrt(r) - 2.) / 3.2; }              // of the map, for a distance from the hole
// Logarithm of how much light the gas swallows when one looks straight through it.
float depth(float r) {
  float d = max(0., r - 9.80), t = r - 13.45;
  return t < 0. ? .86 - .142 * d * d : -1.032 - 1.96 * t / (1. + .13 * t);
}`;
const GAS = `#version 300 es
precision highp float;
precision highp int;
uniform vec2 size;
uniform bool fine;          // draw the smaller eddies
out vec4 color;
${DISK}
const int STEPS = 12;
const float STIR = .031, ROUGH = .82, WIND = 1.32, BORN = 6., SPAN = 2.6, FINER = .8, MIXED = .46;
vec2 lean(ivec2 c, int around, int salt) {
  c.x = (c.x % around + around) % around;
  uvec2 v = uvec2(c.x + salt * 7919, c.y + salt * 104729 + 65536) * 1664525u + 1013904223u;
  v.x += v.y * 1664525u; v.y += v.x * 1664525u; v ^= v >> 16u; v.x += v.y * 1664525u; v.y += v.x * 1664525u; v ^= v >> 16u;
  float a = float(v.x >> 8u) * (TAU / 16777216.);
  return vec2(cos(a), sin(a));
}
vec3 noise(vec2 x, int around, int salt) { // smooth noise and its slope, closed around the hole
  vec2 p = x * float(around) / TAU; ivec2 i = ivec2(floor(p)); vec2 f = p - floor(p);
  vec2 u = f * f * f * (f * (f * 6. - 15.) + 10.), du = 30. * f * f * (f * (f - 2.) + 1.);
  vec2 a = lean(i, around, salt), b = lean(i + ivec2(1, 0), around, salt), c = lean(i + ivec2(0, 1), around, salt), d = lean(i + ivec2(1), around, salt);
  float A = dot(a, f), B = dot(b, f - vec2(1, 0)), C = dot(c, f - vec2(0, 1)), D = dot(d, f - vec2(1));
  return vec3(A + u.x * (B - A) + u.y * (C - A) + u.x * u.y * (A - B - C + D),
              a + u.x * (b - a) + u.y * (c - a) + u.x * u.y * (a - b - c + d) + du * (u.yx * (A - B - C + D) + vec2(B, C) - A));
}
// A thin layer of gas sheared into long streams. Stretch the small
// eddies more than the large ones. Each octave follows the last fold.
vec3 streams(vec2 at) {
  vec2 x = vec2(at.x * TAU, at.y);
  float fringe = smoothstep(.38, .74, at.y);
  vec2 p = x * vec2(1., 9.);
  float fold = .025 * noise(p, 9, 137).x + .016 * noise(p, 21, 261).x;
  p.y += 5. * fold;
  fold += .007 * noise(p, 46, 172).x + .0036 * noise(p, 119, 207).x;
  x.y += fold * (.75 + .59 * fringe);
  vec2 plume = vec2(at.x * TAU, at.y * 3.1);
  vec3 sum = vec3(0.);
  float w = 1., spread = 135.;
  int n = 24;
  for (int k = 0; k < 5; k++) {
    float slope = spread * TAU / float(n);
    vec2 cell = x * vec2(1., slope);
    vec3 a = noise(cell, n, 72 + k), b = noise(cell, n, 82 + k);
    // The third channel traces eddies lifted off the surface.
    int m = (43 << k) + 3;
    vec3 c = noise(plume, m, 92 + k);
    plume += vec2(-c.z, c.y) * (.14 * TAU / float(m));
    sum += w * vec3(a.x, b.x, c.x);
    x += vec2(-a.z * .035, .14 * b.x / slope) * TAU / float(n);
    w *= .93;
    spread *= 1.72;
    n = (3 * n + 1) / 2;
  }
  return 2.30 * sum;
}
void main() {
  vec2 at = gl_FragCoord.xy / size;
  if (fine) {
    color = vec4(clamp(.5 + streams(at) * .1, 0., 1.), 1.);
    return;
  }
  float r = pow(2. + 3.2 * at.y, 2.), weight = 0.;
  float tail = smoothstep(12.6, 19.8, r);
  vec2 x = vec2(at.x * TAU, log(r));    // around, and the logarithm of the distance
  // Stir the outer stream before shear pulls it into strands.
  float surge = 0., rift = 0.;
  if (tail > 0.) {
    surge = noise(x * vec2(1., 1.7), 4, 1921).x;
    rift = noise(x * vec2(1., 7.4), 5, 7755).x;
    float wave = noise(x * vec2(1., 2.1), 31, 971).x + .37 * noise(x, 71, 980).x;
    x.y += tail * (.18 * surge + .083 * rift + .063 * wave);
  }
  vec3 sum = vec3(0);
  for (int k = 0; k < STEPS; k++) {
    // One step back in time: eddies of several sizes, then the inner parts turn faster.
    vec2 stir = vec2(0);
    int n = 7; float strength = STIR;
    for (int o = 0; o < 5; o++) { vec3 e = noise(x, n, 100 + k * 8 + o); stir += strength * TAU / float(n) * vec2(-e.z, e.y); n = n * 2 + 1; strength *= ROUGH; }
    x += stir * (1. - .34 * tail);
    x.x += WIND * (x.y - 2.4);
    x.x += 1.13 * tail * (x.y - 2.84);
    // Matter that came in at that time: clouds and grains.
    float w = exp(-.5 * pow(abs(float(k) - BORN) / SPAN, 2.)), part = 1.;
    n = 9;
    for (int o = 0; o < 6; o++) {
      sum += w * part * vec3(noise(x, n, 4096 + k * 32 + o).x, noise(x, n, 4106 + k * 32 + o).x, noise(x, n, 4116 + k * 32 + o).x);
      weight += w * w * part * part;
      n = n * 2 + 3; part *= FINER;
    }
  }
  vec3 g = sum / sqrt(weight) * 4.;
  // Gas drawn out from smaller radii brings denser knots with it.
  // Soften the peaks but keep the fine structure inside each knot.
  vec3 raw = g;
  g += MIXED * (depth(exp(x.y)) - depth(r));
  g -= tail * (1.61 * surge + 1.38 * rift);
  g -= .81 * smoothstep(12.4, 17.15, r) * max(g - .95, vec3(0));
  g += .34 * tail * raw;
  color = vec4(clamp(.5 + g / 10., 0., 1.), 1);
}`;

const LIGHT = `
// Dense hot strands approach the white point of the film. At lower
// exposure the blue and green channels fall away at different rates.
const vec3 RING = vec3(1., .763, .495);
vec3 diskLight(float e) {
  vec2 heat = e * e / (e * e + vec2(.33, .95));
  return e * vec3(1., .38 + .627 * heat.x, .237 + .747 * heat.y);
}
`;

const SCENE = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
uniform sampler2D path;
uniform vec2 logs;
uniform sampler2D gas, grain;
uniform vec3 eye, right, up;
uniform vec4 view;
uniform float time, fleck;
out vec4 light;
const float PI = 3.14159265, ARC = ${ARC.toFixed(9)}, CRITICAL = ${CRITICAL.toFixed(7)};
const int ROWS = ${ROWS}, COLUMNS = ${COLUMNS};
float line, aim, start;
vec2 follow(float angle) { // 1 / distance from the hole, and its slope
  float x = clamp(angle / ARC, 0., float(COLUMNS) - 1.001), f = fract(x), g = fract(line);
  ivec2 i = ivec2(x, line);
  vec2 a = mix(texelFetch(path, i, 0).xy, texelFetch(path, i + ivec2(0, 1), 0).xy, g);
  vec2 b = mix(texelFetch(path, i + ivec2(1, 0), 0).xy, texelFetch(path, i + ivec2(1), 0).xy, g);
  if (max(a.x, b.x) > 1.) return vec2(1, 0);                     // already inside the hole
  float f2 = f * f, f3 = f2 * f;
  float bend = (2. * f3 - 3. * f2 + 1.) * a.x + (f3 - 2. * f2 + f) * ARC * a.y + (3. * f2 - 2. * f3) * b.x + (f3 - f2) * ARC * b.y;
  float slope = (6. * f2 - 6. * f) * (a.x - b.x) / ARC + (3. * f2 - 4. * f + 1.) * a.y + (3. * f2 - 2. * f) * b.y;
  float c = cos(angle), s = sin(angle);
  return vec2(start * c + aim * s + bend, aim * c - start * s + slope);
}
const float CYCLE = 24., LIFE = 21., PACE = .069;
${DISK}

float hash(vec3 p) { p = fract(p * .1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }

// Each source is fixed on the sky. Rays on either side of the hole
// can see the same cell, with opposite parity and different magnification.
float stars(vec3 d, vec3 across, vec3 dx, vec3 dy, float grid) {
  vec3 a = abs(d); float m = max(a.x, max(a.y, a.z)); int k = a.x == m ? 0 : a.y == m ? 1 : 2;
  vec3 q = d / m * grid, cell = floor(q); cell[k] = sign(d[k]) * 3. * grid;
  vec3 s = cell + .5 + .34 * (2. * vec3(hash(cell + 3.), hash(cell + 7.), hash(cell + 13.)) - 1.); s[k] = sign(d[k]) * grid;
  s = normalize(s) - d;
  vec3 along = cross(across, d);
  vec2 span = vec2(length(vec2(dot(dx, across), dot(dy, across))),
                   length(vec2(dot(dx, along), dot(dy, along)))) / view.z;
  // A finite source limits the length of the image at alignment.
  vec2 width = sqrt(span * span + .046);
  vec2 off = vec2(dot(s, across), dot(s, along)) / (view.z * width);
  float bright = hash(cell + 21.), wide = max(.46, .76 * fleck) * (1. + .31 * pow(bright, 12.));
  float beam = exp(-.5 * dot(off, off) / (wide * wide));
  float flux = min(1.2, inversesqrt(width.x * width.y));
  float fade = 1. - smoothstep(2.6, 7., width.y);
  return beam * (.0024 + .98 * pow(bright, 11.)) * flux * fade;
}

// Keep the exposure of the first frame. As the gas gets moving, let
// successive clouds trade places at nearly constant angular speed.
// The quadratic tips keep both value and slope continuous at replacement.
vec2 weights(vec2 beat) {
  vec2 w = sin(PI * beat);
  float moving = smoothstep(0., 6., abs(time - ${STILL.toFixed(1)}));
  return normalize(w * w / mix(vec2(1.), .018 + w, moving));
}

// Each age of the fine gas follows its own shear and vertical drift.
vec3 gust(vec2 longitude, float y, vec2 gx, vec2 gy, vec2 drift, vec2 weight, float bent, float r) {
  vec2 lifted = vec2(y);
  if (bent > 0.) {
    vec2 loc = TAU * longitude;
    vec2 wind = sin(7. * loc + .89 * r) + .37 * sin(23. * loc - .55 * r) + .175 * cos(53. * loc + 1.27 * r)
              + .068 * sin(147. * loc + .76 * r);
    lifted += (.0056 * bent) * wind;
    // Corrugations in the surface displace adjacent streams together.
    float v = .16 + .44 * y;
    vec2 ridge = vec2(textureLod(grain, vec2(longitude.x, v), 3.8).b,
                      textureLod(grain, vec2(longitude.y, v), 3.8).b);
    lifted += (.061 * bent) * (ridge - .5);
    float footprint = 1. + bent * (.11 + .95 * smoothstep(10.9, 16.6, r));
    gx *= footprint;
    gy *= footprint;
  }
  vec2 x = vec2(longitude.x, lifted.x), z = vec2(longitude.y, lifted.y);
  vec2 du = vec2(gx.y, 0.), dv = vec2(gy.y, 0.);
  vec2 ax = gx + du * drift.x, ay = gy + dv * drift.x, bx = gx + du * drift.y, by = gy + dv * drift.y;
  return weight.x * (textureGrad(grain, x, ax, ay).rgb - .5)
       + weight.y * (textureGrad(grain, z, bx, by).grb - .5);
}

void main() {
  vec2 p = (gl_FragCoord.xy - view.xy) * view.z, shift = ${SPIN.toFixed(1)} * vec2(-eye.y, eye.x);
  float radial = length(p);
  vec3 t = radial > 0. ? (right * p.x + up * p.y) / radial : up;
  float b = max(.0001, view.w * radial * inversesqrt((1. + radial * radial) * (1. - 2. / view.w))), gap = b - CRITICAL;
  start = 1. / view.w;
  aim = sqrt(max(0., 1. / (b * b) - start * start * (1. - 2. * start)));
  float last = float(ROWS) - 1.;
  line = gap < 0. ? clamp(last - last * log(1. - gap / ${FINE}) / logs.x, 0., last - .001)
                  : clamp(last + 1. + last * log(1. + gap / ${FINE}) / logs.y, last + 1., 2. * last + .999);

  ivec2 i = ivec2(COLUMNS - 1, line);
  float leaves = texelFetch(path, i, 0).x, next = texelFetch(path, i + ivec2(0, 1), 0).x;
  leaves = leaves < 0. || next < 0. ? -1. : mix(leaves, next, fract(line));

  // Measure the sky footprint before adjacent rays take different paths through the disk.
  vec3 far = eye * cos(leaves) + t * sin(leaves), dx = dFdx(far), dy = dFdy(far);

  // Crossings of the midplane are half a turn apart. Keep their signs at the equator.
  float height = abs(eye.z), side = eye.z < 0. ? -1. : 1.;
  float tilt = length(vec2(height, t.z)), first = .5 * PI + atan(side * t.z, max(height, 1e-7));
  // Overlap two ages of each scale. Each replacement starts at a new longitude.
  vec2 phase = time / CYCLE + vec2(0., .5), beat = fract(phase);
  vec2 turn_ = fract(floor(phase) * vec2(.618033989, .414213562) + vec2(0, .37));
  vec2 share = weights(beat);

  vec2 young = time / LIFE + vec2(.0, .5);
  vec2 seed = fract(floor(young) * vec2(.381966, .732051) + vec2(.23, .76));
  young = fract(young);
  vec2 mixIn = weights(young);

  // A single opaque surface hides the thin layers when seen from above.
  float face = smoothstep(.076, .48, height);
  float energy = 0.;
  // When looking down the plane, resolve its finite height along the line of sight.
  float clear = 1., open = 1.;
  float across = dot(p, vec2(right.z, up.z)) * view.w;
  float wide = view.z * view.w, grazing = 1. - smoothstep(.0, .027, height);
  // Follow a few chords through the cooler gas lifted by the eddies.
  // Its folds overlap even when the disk is seen exactly on edge.
  float mist = (1. - smoothstep(.09, .25, height)) * smoothstep(20., 39., view.w);
  float extent = 2.9 + 27. * height;
  if (mist > 0. && abs(across) < extent && b < 25.) {
    mist *= 1. - smoothstep(extent - .52, extent, abs(across));
    float c = length(eye.xy);
    vec2 axis = eye.xy / c;
    float x = dot((right.xy * p.x + up.xy * p.y) * view.w, vec2(-axis.y, axis.x));
    float y = across / c, az = atan(axis.y, axis.x == 0. ? .000001 : axis.x) / TAU;
    float haze = 0., offset = dot(shift, vec2(-axis.y, axis.x));
    float lod = clamp(log2(wide * float(textureSize(gas, 0).y) * .103), 1., 4.5);
    const float reach = 22.6, skew = .58;
    for (int j = 0; j < 13; j++) {
      float s = 20.2 - (40.4 / 12.) * float(j) + .36 * sin(2.391 * float(j)), span = 1. - s * start;
      float z = across * span + s * eye.z;
      if (abs(z) >= 2.) continue;
      vec2 loc = vec2(s * c - y * eye.z * span, x * span + offset);
      float r = length(loc);
      if (r <= 9. || r >= reach + skew) continue;
      // The dense sheet breaks up first. A few thin folds extend beyond it.
      // The projected orbital velocity distinguishes the two ends.
      float end = smoothstep(12., 21., r), flank = loc.y / r;
      float sheet = (1. - smoothstep(10.8, 21.1, r)) * (1. - .28 * flank * end);
      float fringe = 1. - smoothstep(13., reach, r - skew * flank);
      float rim = smoothstep(9., 11.3, r) * (sheet + (.20 + .032 * flank) * end * fringe);
      rim *= 1. - smoothstep(1.56, 2., abs(z));
      if (s < 0.) rim *= smoothstep(7., 13., b);
      if (rim <= 0.) continue;
      float azimuth = az + atan(loc.y, loc.x == 0. ? .000001 : loc.x) / TAU + .60 + .014 * end;
      float speed = PACE * pow(r, -1.5);
      vec2 at = azimuth - speed * (beat - .34) * CYCLE + turn_;
      vec2 angle = TAU * at;
      // The diffuse edge settles into shallow ripples. Long chords
      // overlap there, and only a few thin streams stand out.
      vec2 fold = sin(3. * angle + .24 * r) + .38 * sin(7. * angle - .21 * r);
      fold += .22 * sin(17. * angle + 1.27 * r) + .13 * cos(29. * angle - 1.52 * r);
      float rise = dot(share, fold);
      float loft = .055 + (.097 - .032 * flank) * end;
      float dz = z - rise * loft + flank * end * .065;
      if (abs(dz) >= 1.2) continue;
      rim *= 1. - smoothstep(.88, 1.2, abs(dz));
      // Lift and stretch material with the fold. Let the upper and lower
      // filaments separate where the side wind catches the sheet.
      vec2 st = vec2(.006 * dz + .0017 * r, (.073 - .019 * end) * dz + .365 + .0034 * r);
      float fog = lod + .18;
      vec3 smoke = 10. * (share.x * (textureLod(gas, vec2(at.x, 0.) + st, fog).rgb - .5)
                        + share.y * (textureLod(gas, vec2(at.y, 0.) + st, fog).rgb - .5));
      float stretch = 1. - .29 * end;
      float curl = (.077 * smoke.r - .038 * smoke.g + .009 * smoke.b) * stretch;
      dz += curl;
      float sweep = .0013 * dot(share, sin(4. * angle - .91 * r));
      float level = lod + .44 + .26 * end;
      vec2 gust = vec2(.0032 * r + sweep + .0014 * dz + .00086 * smoke.b, .42 + .0026 * r + .163 * dz);
      vec3 eddy = 10. * (share.x * (textureLod(grain, vec2(at.x, 0.) + gust, level).rgb - .5)
                       + share.y * (textureLod(grain, vec2(at.y, 0.) + gust, level).rgb - .5));
      float twist = (.041 * eddy.b + .020 * eddy.g) * stretch;
      vec2 curlAt = vec2(-.0034 * r + .003 * dz - .009 * twist, .48 - .001 * r + .151 * (dz + twist));
      vec3 crest = 10. * (share.x * (textureLod(grain, vec2(at.x, 0.) + curlAt, level + .25).rgb - .5)
                        + share.y * (textureLod(grain, vec2(at.y, 0.) + curlAt, level + .25).rgb - .5));
      dz += twist + .015 * crest.b + .011 * eddy.r * crest.r;
      float branch = dz + (1.18 + .26 * smoke.b) * curl + .039 * eddy.r;
      float thin = 1.24 + 1.36 * end;
      float strands = .82 * exp(-24. * thin * dz * dz) + .86 * exp(-104. * thin * branch * branch + .53 * crest.r);
      // A strand can separate from the fold as it lifts out of the plane.
      float high = dz - end * (.15 * smoke.g + .13 * eddy.b + .16 * rise);
      strands += .41 * end * exp(-98. * high * high + .64 * crest.b);
      strands *= 1. + .51 * end * (smoothstep(-1., 1., eddy.b) - .46);
      float cloud = strands * exp(min(6., (1.19 + .73 * end) * smoke.b + .91 * eddy.g + .67 * crest.g + (.59 + .61 * end) * crest.b));
      float vapor = exp(-(8. - 4.7 * end) * dz * dz + .65 * smoke.b + .48 * eddy.b + .35 * crest.b);
      haze += rim * (cloud / (1. + cloud * .15) + (.232 - .149 * end) * vapor);
    }
    mist *= 1. - smoothstep(8.7, 22.8, abs(x));
    float block = 1. - exp(-.086 * mist * haze * mix(.13, .81, smoothstep(5.8, 10.5, abs(x))));
    energy = 1.53 * block;
    open = clear = 1. - block;
  }
  if (grazing > 0. && abs(across) < 1.4 && b < 16.) {
    // The light across the shadow comes through several narrow folds at different depths.
    float beam = 0., cover = 0., far = smoothstep(7., 16., b);
    for (int j = -1; j <= 1; j++) {
      float layer = float(j), s = 7.35 + 2.48 * layer;
      vec2 loc = (right.xy * p.x + up.xy * p.y) * (view.w - s) + shift + s * eye.xy;
      float r = length(loc);
      float angle = atan(loc.y, loc.x == 0. ? .000001 : loc.x) / TAU + layer * .23;
      float speed = PACE * pow(r, -1.5);
      vec2 at = angle - speed * (beat - .34) * CYCLE + turn_;
      vec2 fresh = angle - speed * (young - .46) * LIFE + seed;
      float depth = across * (1. - s * start) + s * eye.z;
      float v = .28 + .013 * r + .085 * depth, f = .29 + .018 * r + .19 * depth;
      float lod = clamp(log2(wide * float(textureSize(gas, 0).x) * .04), .5, 5.);
      vec3 curl = 10. * (share.x * (textureLod(gas, vec2(at.x, v), lod + 1.36).rgb - .5)
                       + share.y * (textureLod(gas, vec2(at.y, v), lod + 1.36).rgb - .5));
      vec3 fine = 10. * (mixIn.x * (textureLod(grain, vec2(fresh.x + .008 * depth, f), lod).rgb - .5)
                       + mixIn.y * (textureLod(grain, vec2(fresh.y + .008 * depth, f), lod).rgb - .5));
      float center = depth + .031 * layer + .020 * curl.x + .009 * fine.r;
      float breadth = .026 + .42 * wide + 1.36 * height + .024 * far;
      float z = center / breadth;
      float column = exp(-z * z + min(1.6, .49 * curl.g + .59 * fine.g - .31));
      float lifted = center + .085 * curl.r + .032 * fine.b;
      float vapor = exp(-33. * lifted * lifted + min(2.4, 1.1 * curl.b + .48 * fine.r));
      beam += (1.57 * column + .028 * vapor) * (1. - .57 * far);
      cover += column;
    }
    float layer = grazing * (1. - far);
    energy += clear * layer * beam;
    clear *= 1. - layer * (1. - exp(-1.57 * cover));
    open = clear;
  }
  for (int k = 0; k < 2; k++) {
    float angle = first + float(k) * PI;
    vec2 way = follow(angle);
    float u = max(.025, way.x), v = way.y;
    float rate = length(vec2(u, v)), ca = cos(angle), sa = sin(angle);
    vec3 n = eye * ca + t * sa, along = t * ca - eye * sa;
    vec2 q = n.xy / clamp(u, .018, .6) + shift;
    vec2 qx = dFdx(q), qy = dFdy(q);
    if (u > .395 || u < .03 || angle > 5.2 || (k == 1 && gap < 0.)) continue;
    float steep = tilt * u / rate;
    float down = k == 1 ? -side : side;
    vec2 slip = -down * (u * along.xy - v * n.xy) / (rate * sqrt(.005 + steep * steep));
    float bent = smoothstep(1.93, 2.95, angle) * (1. - smoothstep(.17, .68, height));
    float direct = (1. - bent) * (1. - face);
    float cover = (1. - smoothstep(4.2, 5.2, angle)) * (1. - grazing * (1. - smoothstep(1.57, 2.9, angle)));
    cover *= smoothstep(0., .013, tilt);
    // The near side shades the last, highly deflected part of the second image.
    cover *= 1. - smoothstep(3.42, 4.24, angle) * (1. - smoothstep(.21, .81, height));
    if (cover <= 0.) continue;
    float edge = .039 + .63 * wide / max(.035, steep);
    // Spin shifts the apparent inner edge more on the receding side.
    float spin = dot(t.xy, shift);
    float inner = INNER - (.65 - .25 * spin) * spin * smoothstep(1.6, 2.97, angle);
    float radius = length(q), depthStep = .012 * clamp(radius - INNER, 0., 18.);
    // The second image can span several radii in a single pixel.
    float stepR = length(vec2(dot(q, qx), dot(q, qy))) / max(radius, .1);
    edge = min(.85, max(edge, 1.2 * stepR));
    // An image much finer than a pixel would only leave dots.
    cover *= 1. - smoothstep(1.2, 3.6, stepR);
    float pathLength = pow(max(steep, .02), -.3);
    // At a grazing angle the far face spans a range of longitudes.
    // Keep the folds periodic at the map seam.
    float slant = bent * dot(t.xy, vec2(-eye.y, eye.x));
    // The part of the gas that one pixel sees: its own size, and the way through the sheet.
    vec2 smear = slip * (.009 + .0017 * radius);
    float xx = qx.x * qx.x + qy.x * qy.x + smear.x * smear.x, xy = qx.x * qx.y + qy.x * qy.y + smear.x * smear.y, yy = qx.y * qx.y + qy.y * qy.y + smear.y * smear.y;
    float mid = .5 * (xx + yy), off = sqrt(max(0., .25 * (xx - yy) * (xx - yy) + xy * xy));
    vec2 axis = off < 1e-9 ? vec2(1, 0) : normalize(xx > yy ? vec2(mid + off - yy, xy) : vec2(xy, mid + off - xx));
    vec2 long_ = axis * sqrt(mid + off), short_ = vec2(-axis.y, axis.x) * sqrt(max(1e-8, mid - off));
    // Outside the two surface layers, one thin stream carries all the light.
    const float skin = 17., wisps = 20.5;
    for (int i = 1; i >= -1; i--) {
      if (i != 0 && face >= 1.) continue;
      float sheet = float(i) * down;
      vec2 w = q + slip * sheet * depthStep;
      float r = length(w);
      if (r <= inner - edge || r >= (i == 0 ? OUTER : skin)) continue;
      float rim = cover * smoothstep(-edge, edge, r - inner) * (1. - smoothstep(OUTER - 5.8, OUTER, r));
      vec2 e = w / r;
      float near = (1. - smoothstep(.085, .28, steep)) * smoothstep(.05, .72, dot(e, eye.xy));
      vec2 scale = vec2(1. / (TAU * r), .5 / (3.2 * sqrt(r)));
      vec2 gx = vec2(e.x * long_.y - e.y * long_.x, dot(e, long_)) * scale, gy = vec2(e.x * short_.y - e.y * short_.x, dot(e, short_)) * scale;
      float turn = atan(w.y, w.x == 0. ? .000001 : w.x) / TAU, speed = PACE * pow(r, -1.5), out_ = row(r);
      vec3 pick = vec3(equal(ivec3(1, 0, -1), ivec3(sheet)));
      vec2 age = speed * (beat - .34) * CYCLE;
      vec2 at = turn - age + turn_;
      // The velocity changes across the pixel. Carry its footprint along with the gas.
      vec2 shear = age * (9.6 / sqrt(r));
      vec2 ax = vec2(gx.x + shear.x * gx.y, gx.y), ay = vec2(gy.x + shear.x * gy.y, gy.y);
      vec2 bx = vec2(gx.x + shear.y * gx.y, gx.y), by = vec2(gy.x + shear.y * gy.y, gy.y);
      vec2 y = vec2(out_);
      if (bent > 0.) {
        float ragged = smoothstep(11.5, 18.7, r);
        at += (.046 + .051 * ragged) * slant;
        vec2 crest = 5. * TAU * at + 5. * slant + r;
        y += bent * ((.006 + .018 * ragged) * sin(crest) + .009 * ragged * sin(3. * crest - 1.7 * r));
        // Account for the wider range of longitudes near a breaking crest.
        float width = 1. + 1.4 * bent * ragged;
        ax *= width; ay *= width; bx *= width; by *= width;
      }
      vec2 a = vec2(at.x, y.x), b = vec2(at.y, y.y);
      float g = share.x * (dot(pick, textureGrad(gas, a, ax, ay).rgb) - .5)
              + share.y * (dot(pick, textureGrad(gas, b, bx, by).rgb) - .5);
      g *= 10.;
      float surface = .25 * g;
      if (i == 0 && r < wisps) {
        float fine = 1. - smoothstep(13.6, wisps, r);
        vec2 age = speed * (young - .46) * LIFE;
        vec2 drift = age * (9.6 / sqrt(r));
        // The upper skin has a finite height. From the far side its parallax
        // keeps the whole arc from looking along the same spoke of gas.
        float crossFade = smoothstep(0., .052, height);
        float lift = mix(.067 * side, .011 * down + .04 * eye.z * inversesqrt(.0006 + eye.z * eye.z), crossFade);
        float lateralSlip = e.x * slip.y - e.y * slip.x;
        float offset = lift * bent * lateralSlip * inversesqrt(1. + .085 * lateralSlip * lateralSlip) / TAU;
        // On edge, light from a single radius sees a range of turbulent heights.
        float lateral = dot(t.xy, vec2(-eye.y, eye.x));
        float spread = side * .042 * lateral * bent * t.z
                     * inversesqrt(.038 + t.z * t.z) * (1. - smoothstep(.08, .38, height));
        offset -= spread;
        vec2 turn2 = turn - age + seed + offset;
        // Eddies lift long filaments out of the plane. Their radial drift
        // changes with longitude as material flows past the line of sight.
        vec3 buds = gust(turn2, out_, gx, gy, drift, mixIn, bent, r);
        // Both faces show through the thin gas at grazing incidence. The
        // contributions trade places continuously as the eye crosses the plane.
        if (height < .036 && bent > 0.) {
          float rear = lift - .134 * side * (1. - crossFade);
          float other = rear * bent * lateralSlip * inversesqrt(1. + .085 * lateralSlip * lateralSlip) / TAU + spread;
          vec2 back = turn - age + seed + other;
          vec3 through = gust(back, out_, gx, gy, drift, mixIn, bent, r);
          // The upper and lower photospheres have unequal column densities.
          float w = mix(.5 + .32 * side * down, 1., smoothstep(0., .036, height));
          buds = mix(through, buds, w) * inversesqrt(w * w + (1. - w) * (1. - w));
        }
        float h = 10. * fine * (down > 0. ? buds.r : buds.g);
        float knot = 10. * fine * buds.b;
        surface = (.11 + .14 * (1. - fine)) * g + .45 * h + .064 * knot;
        // At high optical depth, fluctuations in density mostly change
        // the depth we see into the gas, and only slightly its brightness.
        float fray = smoothstep(10.6, 15.8, r);
        float roll = mix(.43, .31, bent);
        g = g * mix(roll, 1. - .09 * fine, fray) + h * mix(.66, .58, fray);
        g += (.081 + .08 * fray) * knot * h + (.32 + .35 * fray) * fray * knot;
        g *= 1. - .32 * near - .085 * bent;
      }
      if (i != 0) g *= 1. - .67 * bent * (1. - smoothstep(10., 14., r));
      // Inside, a bright body lies between two veils of cooler threads. Outside there are only threads.
      float loose = smoothstep(9., 14., r), body, hot;
      if (i == 0) {
        // A hot inner rim cools rapidly. Beyond it, thinner gas shows
        // the gaps between bright strands, especially from above.
        float loss = smoothstep(INNER, 12.5, r);
        float tail = smoothstep(13.55, 20.5, r);
        float mass = depth(r) + 2.48 * smoothstep(11.8, 17., r)
                   + .78 * tail - .63 * smoothstep(19.5, 25., r);
        body = exp(mass - .16 + g * (.39 + .65 * loss + .34 * tail)) * mix(1., .70, loose);
        hot = (1.06 + 1.72 * exp(-.93 * (r - INNER))) * exp((.37 + .14 * loss) * g - .22);
        hot *= 1. - .69 * loss * (1. - bent);
        // Bring out the middle radii while keeping the rim and the far folds distinct.
        float shoulder = mix(.47 * max(0., spin), .21, bent);
        hot *= 1. + shoulder * smoothstep(7.3, 11., r) * (1. - smoothstep(13.3, 16.5, r));
        hot *= 1. - .86 * tail * bent;
        float breakUp = bent * smoothstep(10.6, 14., r);
        body *= exp(breakUp * (.25 * g - .60 - .72 * tail));
        // Limit the surface brightness of isolated hot wisps.
        hot *= (1. + .18 * breakUp) * inversesqrt(1. + .79 * breakUp * breakUp * hot * hot);
        hot *= 1. - bent * (.078 + .165 * smoothstep(10.2, 14.6, r));
        // Smooth the fall in brightness along the two arms.
        if (direct > 0. && r > 6.) {
          float d = max(0., r - 8.);
          float fade = direct * smoothstep(6., 12.2, r);
          float column = exp(.58 - .244 * d + .59 * surface);
          float emit = .62 * exp(-.182 * d + .27 * surface);
          body = mix(body, column, fade);
          hot = mix(hot, emit, fade);
        }
        if (face > 0.) {
          // The slow pressure pattern rotates at the orbital rate at r = 10.
          // Small fluctuations within it move with the local gas.
          float phi = TAU * (turn - PACE * (time - ${STILL.toFixed(1)}) / (10. * sqrt(10.)));
          float shell = r + .37 * sin(2. * phi + .36 * r) + .17 * sin(5. * phi - .54 * r)
                        + .068 * cos(9. * phi + .33 * r);
          float wave = .79 * sin((2.64 - .035 * shell) * shell - 2. * phi) + .32 * cos(3.72 * shell - 3. * phi)
                     + .13 * sin(6.7 * shell - 4. * phi);
          wave *= 1. - .44 * smoothstep(9., 16., r);
          float d = r - 8., breaks = smoothstep(5.5, 12.5, r);
          float column = 1.91 * exp(-.173 * d + .68 * wave + .52 * surface);
          float emit = .82 * exp(-.190 * d + (.31 + .22 * breaks) * wave + .28 * surface);
          body = mix(body, column, face);
          hot = mix(hot, emit, face);
        }
        // The last few orbits radiate strongly, with a soft shoulder as
        // the inner edge approaches white.
        float heat = 1. - smoothstep(3.2, 9.85, r);
        hot *= exp2(1.99 * heat);
        hot *= inversesqrt(1. + .105 * heat * hot * hot);
        if (near > 0.) {
          // A shallow ray sees a hot lip and then a deep, cooling column.
          vec2 cloud = turn - speed * (young - .46) * LIFE + seed + .117;
          float v = .31 + .004 * r + .104 * across;
          float lod = clamp(log2(wide * float(textureSize(grain, 0).x) * .045), 1., 6.);
          float froth = 10. * (mixIn.x * (textureLod(grain, vec2(cloud.x, v), lod).b - .5)
                            + mixIn.y * (textureLod(grain, vec2(cloud.y, v), lod).b - .5));
          float lip = 1. - smoothstep(6.15, 10.45, r - .72 * g - .23 * froth);
          float steam = exp(min(2., 1.18 * g + .65 * froth)) * (1. - smoothstep(8., 12.4, r));
          body = mix(body, 1.8 * lip + .17 * steam, near);
          hot = mix(hot, (.28 + 2.41 * lip) * exp(.22 * g) + .073 * steam, near);
        }
      } else {
        body = exp(1.25 * g - 1.59 + mix(-1.80, depth(r), loose)) * smoothstep(4.4, 8.3, r);
        body *= (1. - smoothstep(13.9, skin, r)) * (1. - .49 * bent * smoothstep(10., 14., r));
        hot = .91 * (1. - .56 * smoothstep(7., 19., r)) * (1. + .22 * g);
        body *= (1. - .985 * near) * (1. - face) * (.10 + .90 * bent);
      }
      float flank = direct * smoothstep(9., 14., r);
      hot *= inversesqrt(1. + 3.4 * flank * hot * hot);
      float block = rim * (1. - exp(-body * pathLength));
      energy += clear * block * max(hot, 0.);
      clear *= 1. - block;
    }
    if (k == 0) open = mix(clear, open, smoothstep(1.5, 2.4, angle));
  }
  // Light that has gone once around the hole draws a thin ring.
  float ring = (gap - .043) / max(.042, 1.49 * wide);
  float arc = 0.;
  if (abs(ring) < 7.) {
    // Sample the inner disk through the last loop of the ray. Its
    // approaching limb is brighter and the receding one fades away.
    float drift = dot(t.xy, vec2(-eye.y, eye.x));
    vec2 node = t.xy * eye.z - eye.xy * t.z;
    float longitude = atan(node.y, node.x == 0. ? .000001 : node.x) / TAU;
    vec2 at = longitude - (PACE / (6. * sqrt(6.))) * (beat - .34) * CYCLE + turn_;
    float cloud = share.x * (textureLod(gas, vec2(at.x, row(6.)), 4.3).g - .5)
                + share.y * (textureLod(gas, vec2(at.y, row(6.)), 4.3).g - .5);
    float glow = (.123 + 1.04 * smoothstep(-.99, .75, -drift)) * exp(3.45 * cloud * smoothstep(.01, .18, tilt));
    arc = open * glow * (.77 * exp(-ring * ring) + .136 * exp(-.167 * ring * ring));
  }

  // Rays that escape carry the stars.
  float dots = 0.;
  if (leaves > 0. && gap > .4 && clear > .04) {
    vec3 axis = cross(eye, t);
    dots = (1. - smoothstep(118., 330., view.w)) * clear * .80 * stars(far, axis, dx, dy, 29.) * smoothstep(.4, 1.1, gap);
  }
  // The ring fades out before the stellar images begin. Use one signed channel for both.
#ifdef SHORT_RANGE
  // The lens averages linear light. Save a second exposure in alpha
  // so the direct image can keep more steps in the dark threads.
  light = vec4(energy * .125, arc, sqrt(dots), sqrt(energy * .125));
#else
  light = vec4(energy, arc - dots, 0., 1.);
#endif
}`;

// Light that the lens scatters: much of it falls close by, a little of it far away.
const SMOOTH = `
vec3 smoothly(sampler2D map, vec2 q, float level) { // a small copy without its squares
  vec2 s = vec2(textureSize(map, int(level))), x = q * s - .5, f = fract(x); x -= f;
  vec2 a = 1. - f, w0 = a * a * a / 6., w1 = (4. - 6. * f * f + 3. * f * f * f) / 6., w3 = f * f * f / 6., w2 = 1. - w0 - w1 - w3;
  vec2 g0 = w0 + w1, g1 = w2 + w3, h0 = (x - .5 + w1 / g0) / s, h1 = (x + 1.5 + w3 / g1) / s;
  return g0.y * (g0.x * textureLod(map, h0, level).rgb + g1.x * textureLod(map, vec2(h1.x, h0.y), level).rgb)
       + g1.y * (g0.x * textureLod(map, vec2(h0.x, h1.y), level).rgb + g1.x * textureLod(map, h1, level).rgb);
}`;
// A small copy of the scene. Each of its cells holds the mean of all the light that falls on it.
const GATHER = `#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D scene;
uniform vec2 size;
out vec4 color;
void main() {
  vec2 n = ceil(vec2(textureSize(scene, 0)) / size);
  vec4 sum = vec4(0);
  for (float y = .5; y < n.y; y++) for (float x = .5; x < n.x; x++)
    sum += textureLod(scene, (gl_FragCoord.xy - .5 + vec2(x, y) / n) / size, 0.);
  color = sum / (n.x * n.y);
}`;
const GLARE = `#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D scene;
uniform vec2 size;
uniform float hole;    // radius of the shadow in cells of the small copy
uniform float rim;     // the same as it is seen now, also from near
out vec4 color;
${SMOOTH}
${LIGHT}
vec3 spread(vec2 q, float width) {
  vec2 dims = vec2(textureSize(scene, 0));
  float last = max(0., floor(log2(max(dims.x, dims.y))) - 1.);
  float l = clamp(log2(max(1., width * hole)), 0., last);
  // Close to the source, two bilinear samples suffice.
  float low = floor(l);
  vec3 c = width < .05 ? mix(textureLod(scene, q, low).rgb, textureLod(scene, q, low + 1.).rgb, fract(l))
                       : mix(smoothly(scene, q, low), smoothly(scene, q, low + 1.), fract(l));
#ifdef SHORT_RANGE
  c.x *= 8.;
#endif
  // Only a little of the cool gas reaches the halo. Keep the threshold
  // soft so glints crossing a pixel do not switch the glow on and off.
  vec3 tint = mix(vec3(1., .67, .45), vec3(1., .967, .885), smoothstep(.04, 1.38, c.x));
  return c.x * (.35 + .65 * smoothstep(.08, .54, c.x)) * tint + max(0., c.y) * RING;
}
void main() {
  vec2 q = gl_FragCoord.xy / size;
  vec3 core = .112 * spread(q, .009) + .089 * spread(q, .038) * vec3(1., .98, .95);
  vec3 halo = .106 * spread(q, .10) * vec3(1., .975, .88) + .105 * spread(q, .225) * vec3(1., .93, .81);
  vec3 bloom = .162 * spread(q, .54) * vec3(1., .89, .71) + .24 * spread(q, 1.21) * vec3(1., .86, .68);
  // The shadow stays black. Only close to its rim there is a thin veil.
  float open = smoothstep(1.05, 1.6, length((q - .5) * vec2(textureSize(scene, 0))) / rim);
  color = vec4(core + halo * mix(.33, 1., open) + bloom * open, 1.);
#ifdef SHORT_RANGE
  // Give the faint light across the shadow enough steps in an eight bit buffer.
  color.rgb = sqrt(color.rgb);
#endif
}`;
const FILM = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
uniform sampler2D scene, glare;
uniform vec2 size;
uniform float tick, speck;    // number of the picture, size of a grain in pixels
uniform float shade, glow;
out vec4 color;
${SMOOTH}
${LIGHT}
float dice(ivec2 c, int k) {
  uvec3 v = uvec3(c, k) * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y; v ^= v >> 16u; v.x += v.y * v.z;
  return float(v.x >> 8u) / 16777216.;
}
void main() {
  vec2 q = gl_FragCoord.xy / size, g = gl_FragCoord.xy / speck, f = fract(g);
  vec4 c = texelFetch(scene, ivec2(gl_FragCoord.xy), 0);
  vec3 veil = smoothly(glare, q, 0.);
#ifdef SHORT_RANGE
  c.r = 8. * c.a * c.a;
  c.b *= c.b;
  veil *= veil;
#else
  c.z = max(0., -c.y);
#endif
  // Hold back bright stars near the upper and lower edges of the frame.
  float margin = smoothstep(.19, .285, abs(q.y - .5));
  c.b /= 1. + (3.8 + 18.2 * (1. - smoothstep(.15, .31, abs(q.x - .5)))) * margin * c.b;
  // Let the bottom of a tilted disk fall into shade under the caption.
  float foot = q.y + .83 * (q.x - .5) * (q.x - .5), dark = 1. - shade * (1. - smoothstep(.084, .212, foot));
  dark *= dark; c.r *= mix(.03, 1., dark); veil *= mix(.03, 1., dark);
  c.r *= glow; c.g *= glow; veil *= glow;
  vec3 gas = diskLight(c.r) + veil;
  vec3 x = gas + max(0., c.g) * RING + c.b * vec3(.96, .97, 1.);
  float gain = .26 + 1.33 * x.r / (1. + .056 * x.r);
  float exposure = .996 * gain / (1. + x.r * gain);

  // Cooler, thinner strands turn amber before they fade.
  float level = exposure * gas.r;
  float tint = gas.r * smoothstep(.003, .064, level) * (1. - smoothstep(.14, .54, level));
  x += vec3(.153, .062, -.116) * tint;
  x *= exposure;
  x = mix(12.92 * x, 1.055 * pow(x, vec3(1. / 2.4)) - .055, step(.0031308, x));
  // Grain: least in full light.
  ivec2 i = ivec2(g); int k = int(tick); f = f * f * (3. - 2. * f);
  float n = mix(mix(dice(i, k), dice(i + ivec2(1, 0), k), f.x), mix(dice(i + ivec2(0, 1), k), dice(i + ivec2(1), k), f.x), f.y) - .5;
  float l = dot(x, vec3(.333));
  x += smoothstep(.0001, .024, l) * (n * mix(.018, .009, l) + (dice(ivec2(gl_FragCoord.xy), k + 64) - .5) / 255.);
  color = vec4(x, 1);
}`;

// How far the shadow reaches from the middle of the picture, for a camera at this distance.
function shadow(distance) {
  const r = Math.max(3.01, distance), s = CRITICAL * Math.sqrt(1 - 2 / r) / r;
  return s / Math.sqrt(1 - s * s);
}

async function prepare(canvas) {
  const gl = canvas.getContext('webgl2', {
    alpha: false, antialias: false, depth: false, failIfMajorPerformanceCaveat: true
  });
  if (!gl) return;
  function free() {
    canvas.width = canvas.height = 0;
    if (!gl.isContextLost()) gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
  gl.disable(gl.DITHER);   // grain is added after exposure
  // Drawn by the processor this would stutter, and the picture is better. Chrome says
  // so by itself, Firefox only by the name.
  if (/basic render|llvmpipe|swiftshader/i.test(gl.getParameter(gl.RENDERER))) return free();
  const deep = gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float');
  const parallel = gl.getExtension('KHR_parallel_shader_compile');
  const rest = time => new Promise(done => setTimeout(done, time));
  // Wait until the graphics chip has done what it was given, without holding up the page.
  async function ready() {
    const mark = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    for (let turn = 0; mark && turn < 500 && !gl.isContextLost(); turn++) {
      await rest(8);
      if (gl.clientWaitSync(mark, 0, 0) !== gl.TIMEOUT_EXPIRED) break;
    }
    gl.deleteSync(mark);
  }

  function build(source) {
    // Without a floating point target, store the square root so highlights still fit.
    if (!deep) source = source.replace('#version 300 es', '#version 300 es\n#define SHORT_RANGE');
    const program = gl.createProgram();
    for (const [type, text] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, source]]) {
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
  const gas = build(GAS), scene = build(SCENE), gather = build(GATHER), glare = build(GLARE), film = build(FILM);
  if (!parallel) await ready();
  for (const { program } of [gas, scene, gather, glare, film]) {
    while (parallel && !gl.isContextLost() && !gl.getProgramParameter(program, parallel.COMPLETION_STATUS_KHR)) await rest(25);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return free();
  }

  function texture(unit, wrap, min, mag) {
    const made = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, made);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, min);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, mag);
    return made;
  }
  const buffer = gl.createFramebuffer();
  function drawInto(target, width, height) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, target && buffer);
    if (target) gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target, 0);
    gl.viewport(0, 0, width, height);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  texture(0, gl.CLAMP_TO_EDGE, gl.NEAREST, gl.NEAREST);
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RG32F, COLUMNS, ROWS * 2);
  const table = new Float32Array(COLUMNS * ROWS * 4);

  // The maps of the gas are worked out in stripes, so that a slow graphics chip never holds up the page.
  const scale = Math.min(screen.width, screen.height) > 700 && gl.getParameter(gl.MAX_TEXTURE_SIZE) >= 3072 ? 1 : .5;
  const lean = gl.getExtension('EXT_texture_filter_anisotropic');
  for (const [unit, w, h, fine] of [[1, 2048 * scale, 1408 * scale, 0], [5, 3072 * scale, 1024 * scale, 1]]) {
    const stripe = fine ? 256 : 64;
    const made = texture(unit, gl.REPEAT, gl.LINEAR_MIPMAP_LINEAR, gl.LINEAR);
    gl.texStorage2D(gl.TEXTURE_2D, Math.floor(Math.log2(w)) + 1, gl.RGB10_A2, w, h);
    if (lean) gl.texParameterf(gl.TEXTURE_2D, lean.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(fine ? 2 : 8, gl.getParameter(lean.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
    for (let y = 0; y < h; y += stripe) {
      gl.useProgram(gas.program);
      gl.uniform2f(gas.at('size'), w, h);
      gl.uniform1i(gas.at('fine'), fine);
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(0, y, w, stripe);
      drawInto(made, w, h);
      gl.disable(gl.SCISSOR_TEST);
      await ready();
      if (gl.isContextLost()) return free();
    }
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.generateMipmap(gl.TEXTURE_2D);
  }

  gl.deleteProgram(gas.program);

  gl.useProgram(scene.program);
  gl.uniform1i(scene.at('path'), 0);
  gl.uniform1i(scene.at('gas'), 1);
  gl.uniform1i(scene.at('grain'), 5);
  gl.useProgram(gather.program);
  gl.uniform1i(gather.at('scene'), 2);
  gl.useProgram(glare.program);
  gl.uniform1i(glare.at('scene'), 7);
  gl.useProgram(film.program);
  gl.uniform1i(film.at('scene'), 2);
  gl.uniform1i(film.at('glare'), 6);

  let picture, small, soft, wide = 0, high = 0, across = 0, down = 0, bentFor = 0, bentReach = 0;
  // radius: of the shadow in pixels, as seen from the first view.
  // share: how much of the new picture goes into the last one, to average them.
  // cells: size of the small copy for the glow. It depends on the window alone, so a picture with fewer pixels glows the same.
  function draw({ width, height, radius, eye, right, up, distance, time, fleck, glow = 1, share = 1, cells = [Math.ceil(width / 4), Math.ceil(height / 4)] }) {
    if (width !== wide || height !== high) {
      canvas.width = wide = width;
      canvas.height = high = height;
      share = 1;
      if (picture) gl.deleteTexture(picture);
      picture = texture(2, gl.CLAMP_TO_EDGE, gl.LINEAR, gl.LINEAR);
      gl.texStorage2D(gl.TEXTURE_2D, 1, deep ? gl.RG16F : gl.RGBA8, width, height);
    }
    if (cells[0] !== across || cells[1] !== down) {
      [across, down] = cells;
      if (small) { gl.deleteTexture(small); gl.deleteTexture(soft); }
      soft = texture(6, gl.CLAMP_TO_EDGE, gl.LINEAR, gl.LINEAR);
      gl.texStorage2D(gl.TEXTURE_2D, 1, deep ? gl.RGBA16F : gl.RGBA8, across, down);
      small = texture(7, gl.CLAMP_TO_EDGE, gl.LINEAR_MIPMAP_NEAREST, gl.LINEAR);
      gl.texStorage2D(gl.TEXTURE_2D, Math.floor(Math.log2(Math.max(across, down))) + 1, deep ? gl.RG16F : gl.RGBA8, across, down);
    }
    const pixel = shadow(HOME.distance) / radius;
    const corner = Math.hypot(width, height) / 2 * pixel;
    const reach = Math.max(2, 1.03 * distance * corner / Math.hypot(1, corner) / Math.sqrt(1 - 2 / distance) - CRITICAL);
    if (distance !== bentFor || reach !== bentReach) {
      bendLight(table, distance, reach);
      gl.activeTexture(gl.TEXTURE0);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, COLUMNS, ROWS * 2, gl.RG, gl.FLOAT, table);
      bentFor = distance;
      bentReach = reach;
    }
    gl.useProgram(scene.program);
    gl.uniform2f(scene.at('logs'), Math.log1p(CRITICAL / FINE), Math.log1p(reach / FINE));
    gl.uniform3fv(scene.at('eye'), eye);
    gl.uniform3fv(scene.at('right'), right);
    gl.uniform3fv(scene.at('up'), up);
    gl.uniform4f(scene.at('view'), width / 2, height / 2, pixel, distance);
    // Advance both the flow and the age of the eddies. This bounds the
    // shear of each strand and leaves the film grain on its own clock.
    gl.uniform1f(scene.at('time'), STILL + (time - STILL) * FLOW);
    gl.uniform1f(scene.at('fleck'), fleck);
    if (share < 1) {
      gl.enable(gl.BLEND);
      gl.blendColor(0, 0, 0, share);
      gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA);
    }
    drawInto(picture, width, height);
    gl.disable(gl.BLEND);
    gl.useProgram(gather.program);
    gl.uniform2f(gather.at('size'), across, down);
    drawInto(small, across, down);
    gl.activeTexture(gl.TEXTURE7);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.useProgram(glare.program);
    gl.uniform2f(glare.at('size'), across, down);
    const apparent = radius * Math.min(1, HOME.distance / distance);
    gl.uniform1f(glare.at('hole'), apparent * across / width);
    gl.uniform1f(glare.at('rim'), shadow(distance) / pixel * across / width);
    drawInto(soft, across, down);
    gl.useProgram(film.program);
    gl.uniform2f(film.at('size'), width, height);
    gl.uniform1f(film.at('tick'), Math.floor(time * 24));
    gl.uniform1f(film.at('speck'), Math.max(1, apparent / 190));
    gl.uniform1f(film.at('glow'), glow);
    gl.uniform1f(film.at('shade'), Math.max(0, Math.min(1, distance / HOME.distance * 4 - 3)));
    drawInto(null, width, height);
  }
  return { draw, free };
}

const ease = (from, to, t) => from + (to - from) * t;

// Where the camera stands: the direction towards it, and what is to the right and
// up in its picture.
function pose(azimuth, elevation) {
  const ca = Math.cos(azimuth), sa = Math.sin(azimuth), ce = Math.cos(elevation), se = Math.sin(elevation);
  return { eye: [ce * ca, ce * sa, se], right: [-sa, ca, 0], up: [-se * ca, -se * sa, ce] };
}
const heightOf = ({ eye }) => Math.asin(Math.max(-1, Math.min(1, eye[2])));
// The same picture from another height above the disk.
function raise(view, height) {
  const { eye, up } = view, flat = Math.hypot(eye[0], eye[1]), over = eye[2] < 0 ? 1 : -1;
  const [x, y] = flat > 1e-4 ? [eye[0] / flat, eye[1] / flat] : [over * up[0], over * up[1]];
  const angle = height - heightOf(view), c = Math.cos(angle), s = Math.sin(angle);
  const move = v => { const out = v[0] * x + v[1] * y, more = out * c - v[2] * s - out; return [v[0] + more * x, v[1] + more * y, out * s + v[2] * c]; };
  return { ...view, eye: move(eye), right: move(view.right), up: move(up) };
}

// Integral of a smooth rise from rest to unit speed.
function running(time, duration) {
  if (time >= duration) return time - duration / 2;
  const f = time / duration;
  return time * f * f * (1 - f / 2);
}

// Left alone the camera swings up and down. Near the plane or a pole it turns back on the same side.
function swinging(height) {
  const a = Math.abs(height);
  return wave => a < .045 ? .02 * (1 - Math.cos(wave)) : a > 1.52 ? -.02 * (1 - Math.cos(wave)) : .04 * Math.sin(wave);
}
// Carry the whole camera frame, including any roll left by a hand.
function around({ from, time, swing }, share) {
  const h = heightOf(from), rise = share * swing(time * Math.PI / 30);
  const view = raise(from, h + (h < 0 ? -rise : rise));
  const angle = -time * Math.PI / 180, c = Math.cos(angle), s = Math.sin(angle);
  for (const side of ['eye', 'right', 'up']) {
    const [x, y, z] = view[side];
    view[side] = [x * c - y * s, x * s + y * c, z];
  }
  return view;
}

// The last scene: a drag turns the view, the hole draws the camera in, and going on
// downwards falls into it.
// atRest: resolves when the page does not slide. Before that nothing changes in it.
export async function openHole(section, atRest) {
  const words = section.querySelector('.ask'), box = words.firstElementChild;
  const letteringSize = narrow => words.classList.toggle('narrow', narrow);

  const canvas = document.createElement('canvas');
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', section.querySelector('img').alt);
  const stage = await prepare(canvas);
  if (!stage) return;
  await atRest();
  const { draw, free } = stage;
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  // A finger anywhere on this scene turns the hole.
  // By keyboard the arrow keys turn it.
  const reach = document.createElement('div');
  reach.className = 'reach';
  reach.tabIndex = 0;
  reach.setAttribute('role', 'application');
  reach.setAttribute('aria-label', 'Black hole. Turn it with the arrow keys.');
  const end = new AbortController(), signal = end.signal;
  let view = { ...pose(HOME.azimuth, HOME.elevation), distance: HOME.distance };
  let request = 0, last = 0, drawn = 0, origin = STILL, elapsed = 0, busyUntil = 0;
  const pressed = new Set();
  let orbit, resume = 0;
  let fall, hold, dragged = false, spinX = 0, spinY = 0, still = 0;
  let near = 1, pull = 0, caught = false;               // the share of the way that is left, and how fast it goes
  // Share of the screen's pixels drawn while moving, and at rest.
  let quick = .72, fine = 1, times = [], wasBusy, before = [0, 0], late = [];

  section.querySelector('.backdrop').append(canvas);
  section.prepend(reach);
  section.classList.add('live');
  let wide = 1, high = 1, radius = 1, sizes = [], placed;
  function fit() {
    const w = canvas.clientWidth || 1, h = canvas.clientHeight || 1, r = words.offsetWidth / 2 || 1;
    if (sizes.length && w === wide && h === high && r === radius) return;
    cancelDrag();
    wide = w;
    high = h;
    radius = r;
    // How much room the words take, with a large question and with a smaller one.
    busyUntil = sizes.length ? performance.now() + 200 : 0;
    sizes = [false, true].map(narrow => { letteringSize(narrow); return [box.offsetWidth / 2 / radius, box.offsetHeight / 2 / radius]; });
    placed = undefined;
    before = [0, 0];                                  // another size, another speed
    times = [];
    wake();
  }
  const watch = new ResizeObserver(fit);
  watch.observe(canvas);

  function wake() {
    if (!canvas.isConnected || !sizes.length) return;
    if (!request && section.classList.contains('reached')) {
      last = drawn = performance.now();
      times = late = [];
      still = 0;
      request = requestAnimationFrame(frame);
    }
  }

  function frame(now) {
    request = requestAnimationFrame(frame);
    // A rotation can change the layout one frame before ResizeObserver runs.
    if (wide !== canvas.clientWidth || high !== canvas.clientHeight) fit();
    const step = Math.max(0, Math.min(.05, (now - last) / 1000));
    last = now;
    if (!calm.matches && wasBusy !== undefined) elapsed += step;

    // On the way in the words fade away.
    box.style.opacity = near < .6 ? Math.max(0, near / .2 - 2) : '';
    if (!hold && (spinX || spinY)) {
      turn(spinX * step, spinY * step);
      const slow = Math.exp(-3.2 * step);
      spinX *= slow;
      spinY *= slow;
      if (Math.hypot(spinX, spinY) < 4) {
        spinX = spinY = 0;
        section.classList.remove('drifting');
      }
    }
    // Nobody can stay for ever. The camera falls freely, slowly at first and then faster and faster. A hand only delays it.
    // It waits for whoever has enlarged the page. They would arrive at an Earth that is cut off at both sides.
    if (!calm.matches && (fall || section.classList.contains('here'))) {
      if (!caught) {
        section.classList.toggle('caught', caught = true);
        if (!pressed.size) section.scrollIntoView({ behavior: 'instant' });         // the last pixel, which the fall would leave out
      }
      const want = fall?.quick ? LINGER / DROP : fall ? 1 : window.visualViewport?.scale > 1.1 ? 0 : hold || pressed.size || now < resume ? .25 : 1;
      pull += (want - pull) * (1 - Math.exp(-step * (fall?.quick ? 2.4 : .6)));
      const before = risen();
      near = Math.max(INSIDE, near - Math.min(pull * step / (1.5 * LINGER * Math.sqrt(near)), 2.4 * near * step));   // the shadow never grows too fast to follow
      if (before < 1) rise((risen() - before) / (1 - before), 1.6 * step);
      section.classList.toggle('falling', near < .5);
      const light = Math.min(1, 7.25 - 12.5 * shadow(view.distance * near) / shadow(HOME.distance) * radius / Math.hypot(wide, high));
      canvas.style.opacity = light < 1 ? Math.max(0, light).toFixed(3) : '';      // the last light goes out where the shadow reaches the corners
      if ((light <= 0 || near < .2) && !fall) section.dispatchEvent(new Event('fallen', { cancelable: true }));
      if (light <= 0 || near === INSIDE) {
        cancelAnimationFrame(request);
        request = 0;
        settle(true);
        return;
      }
    }

    // A fall that began by itself goes on as it was, at full resolution.
    const moving = Boolean(fall?.quick || spinX || spinY || (hold && dragged)) || now < busyUntil;
    // Unattended motion keeps the full resolution. Start from the last
    // frame of the drag, including its coast, without resetting the view.
    if (!moving && !hold && !pressed.size && !calm.matches && now >= resume) {
      if (!orbit) orbit = { from: view, time: 0, run: 0, swing: swinging(heightOf(view)) };
      else {
        const next = orbit.run + Math.min(step, (now - resume) / 1000);
        orbit.time += running(next, 2) - running(orbit.run, 2);
        orbit.run = next;
        view = around(orbit, 1 - risen());
      }
    }
    if (fall?.quick || spinX || spinY || (hold && dragged)) busyUntil = now + 220;
    // Limit the unattended view to the cadence of a 60 Hz screen.
    if (!moving && now - drawn < 12) return;
    const gap = now - drawn;
    if (moving === wasBusy) times.push(gap);
    else { wasBusy = moving; times = []; }
    drawn = now;
    still = moving ? 0 : still + 1;
    // Fewer pixels help only while pixels take the time. A phone that saves power
    // shows 30 frames a second at any size, and then more of them are as good.
    if (times.length === 14) {
      const middle = times.slice(3).sort((a, b) => a - b)[5], k = moving ? 0 : 1;
      if (before[k] && middle > before[k] * .93) {
        if (moving) quick = Math.min(.72, quick / .8);
        else fine = Math.min(1, fine / .8);
        before[k] = Infinity;
      } else if (before[k] !== Infinity && (moving ? quick > .32 : fine > .5) && middle > 21) {
        before[k] = middle;
        if (moving) quick = Math.max(.32, quick * .8);
        else fine = Math.max(.5, fine * .8);
      }
      times = [];
    }
    // A machine that still cannot keep up gets the still picture.
    late = gap > 110 && gap < 5000 ? [...late, gap] : [];
    const lost = late.reduce((a, b) => a + b, 0);
    if (late.length > 2 && lost > 1500) {
      if (fine === .5 && quick === .32 || lost / late.length > 400) return stop();
      fine = .5;
      quick = .32;
      times = late = [];
    }

    paint(moving);
    if (calm.matches && still > 12) {
      cancelAnimationFrame(request);
      request = 0;
    }
  }

  function paint(moving) {
    const whole = Math.min(devicePixelRatio || 1, 2, Math.sqrt(2.4e6 / (wide * high))), scale = whole * (moving ? Math.min(quick, fine) : fine);
    const clock = origin + running(elapsed, .4);
    write();
    draw({ ...closer(view), width: Math.max(2, Math.round(wide * scale)), height: Math.max(2, Math.round(high * scale)), radius: radius * scale, time: clock, fleck: Math.max(.62, .44 * scale), share: still > 1 ? Math.min(1, Math.max(.55, 1.15 - 2 * near)) : 1, cells: [Math.ceil(wide * whole / 4), Math.ceil(high * whole / 4)] });
  }

  function begin() {
    orbit = wasBusy = undefined;
    origin = STILL;
    elapsed = resume = busyUntil = pull = still = 0;
    near = 1;
    canvas.style.opacity = box.style.opacity = '';
    view = { ...pose(HOME.azimuth, HOME.elevation), distance: HOME.distance };
    section.classList.remove('turned', 'drifting');
  }

  function settle(arrived) {
    caught = false;
    section.classList.remove('caught');
    fall?.done(arrived);
    fall = undefined;
  }

  // On the way in the camera rises above the disk, or sinks below it, until the shadow lies open. It goes on from
  // the view that a hand has left, at 1.6 radians a second at most, so nothing jumps where the hand takes it across the disk.
  function risen() { const t = Math.min(1, Math.log(near) / Math.log(.13)); return t * t * (3 - 2 * t); }
  function rise(share, most) {
    const from = orbit?.from ?? view, h = heightOf(from), way = Math.min(most, share * Math.max(0, 1.05 - Math.abs(h)));
    const to = raise(from, h < 0 ? h - way : h + way);
    if (!orbit) { view = to; return; }
    orbit.from = to;
    view = around(orbit, 1 - risen());
  }
  // The nearer the gas, the smaller the aperture.
  const closer = from => near === 1 ? from : { ...from, distance: from.distance * near, glow: Math.max(.35, Math.sqrt(near)) };

  // Every direction goes on without an end. A stroke over the short side of the
  // picture is half a turn.
  function turn(x, y) {
    orbit = undefined;
    const pace = Math.PI / Math.min(wide, high);
    for (const [side, angle] of [['right', -x * pace], ['up', y * pace]]) {
      const c = Math.cos(angle), s = Math.sin(angle), { eye, [side]: other } = view;
      view.eye = eye.map((v, i) => v * c + other[i] * s);
      view[side] = other.map((v, i) => v * c - eye[i] * s);
    }
  }

  // The words stand upright in the part of the shadow that the disk leaves free,
  // however it lies across it. On its side it leaves less, and then they become smaller.
  function write() {
    // The lettering need not follow the small rise of the camera.
    const base = orbit?.from ?? view;
    const [a, b, height] = [base.right[2], base.up[2], base.eye[2]].map(v => +v.toFixed(3)), key = [a, b, height].join();
    if (key === placed) return;
    placed = key;
    const slope = Math.hypot(a, b), over = height < 0 ? -1 : 1, x = slope > .02 ? over * a / slope : 0, y = slope > .02 ? over * b / slope : 1;
    const band = INNER / CRITICAL * Math.abs(height), usual = .5 - .45 * Math.abs(height);
    let best = { score: -1 };
    sizes.forEach(([w, h], narrow) => {
      for (let far = 0; far < .8; far += .01) {
        // Clear of the disk's near edge, and inside the shadow.
        const front = (far + band - .1) / (w * Math.abs(x) + h * Math.abs(y));
        const p = far * Math.abs(x), q = far * Math.abs(y), m = w * w + h * h, n = p * w + q * h;
        const rim = (Math.sqrt(Math.max(0, n * n - m * (p * p + q * q - .9))) - n) / m;
        const size = Math.min(1, .70 / w, front, rim), score = size - .12 * narrow - .3 * Math.abs(far - usual);
        if (score > best.score) best = { score, size, far, narrow };
      }
    });
    letteringSize(best.narrow === 1);
    for (const [name, v] of [['--x', best.far * x], ['--y', -best.far * y], ['--size', best.size]]) words.style.setProperty(name, v.toFixed(4));
  }

  // Pause even before the first stroke. A pinch may cancel its pointers
  // before the last finger lifts. Leave scrolling and zoom to the page.
  const watchPress = { capture: true, passive: true, signal };
  function press(event) {
    if (fall || event.button) return;
    pressed.add(event.pointerId ?? 'touch');
    spinX = spinY = 0;
    section.classList.remove('drifting');
    if (orbit) orbit.run = 0;
  }
  function release(event) {
    if (event.touches?.length || !pressed.delete(event.pointerId ?? 'touch')) return;
    if (!pressed.size) resume = performance.now() + 5000;
  }
  for (const type of ['pointerdown', 'touchstart']) section.addEventListener(type, press, watchPress);
  for (const type of ['pointerup', 'pointercancel', 'touchend', 'touchcancel']) window.addEventListener(type, release, watchPress);
  for (const type of ['blur', 'pagehide']) window.addEventListener(type, () => {
    if (pressed.size) resume = performance.now() + 5000;
    pressed.clear();
  }, { signal });

  const cancelDrag = turning(section, signal, e => {
    dragged = false;
    return !fall && !e.target.closest('a,button');
  }, hand => {
    section.classList.add('turned');
    hold = hand;
    dragged = true;
    spinX = spinY = 0;
  }, (hand, x, y, time) => {
    const passed = Math.max(1, time - hand.time) / 1000;
    spinX = ease(spinX, x / passed, .4);
    spinY = ease(spinY, y / passed, .4);
    turn(x, y);
    wake();
  }, (hand, event) => {
    if (!event || event.timeStamp - hand.time > 90 || calm.matches) spinX = spinY = 0;
    const most = Math.min(1, 2 * Math.min(wide, high) / (Math.hypot(spinX, spinY) || 1));
    spinX *= most;
    spinY *= most;
    hold = undefined;
    section.classList.toggle('drifting', Boolean(spinX || spinY));
  });
  section.addEventListener('dragstart', event => event.preventDefault(), { signal });
  // One stroke of an arrow key is an eighteenth of the way around, and a held one goes on.
  reach.addEventListener('keydown', event => {
    const [x, y] = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key] ?? [];
    if (x === undefined || fall || hold || pressed.size || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    spinX = spinY = still = 0;
    section.classList.remove('drifting');
    section.classList.add('turned');
    const pace = Math.min(wide, high) / 18;
    busyUntil = performance.now() + 400;
    resume = performance.now() + 5000;
    turn(x * pace, y * pace);
    wake();
  }, { signal });
  // Whoever asks for less motion in the middle of it gets it at once.
  calm.addEventListener('change', () => {
    if (calm.matches) {
      origin += running(elapsed, .4);
      elapsed = 0;
      orbit = undefined;
      near = 1;
      spinX = spinY = 0;
      canvas.style.opacity = '';
      section.classList.remove('drifting', 'falling');
      settle(true);
    }
    wake();
  }, { signal });
  section.addEventListener('click', event => {
    if (!dragged || !event.detail) return;            // one by keyboard always counts
    dragged = false;
    event.preventDefault();
    event.stopPropagation();
  }, { capture: true, signal });

  const scene = {
    close() { settle(false); stop(); },
    // It goes on from the picture of the first view, which is on screen already.
    show() {
      if (request || fall) return;
      begin();
      wake();
    },
    hide() {
      cancelAnimationFrame(request);
      request = 0;
      cancelDrag();
      pressed.clear();
      orbit = undefined;
      spinX = spinY = 0;
      caught = false;
      section.classList.remove('drifting', 'caught', 'falling');
      settle(false);
      if (signal.aborted) return;
      begin();                                         // whoever comes back finds the first view again
      paint();
    },
    // Resolves in the dark, with the whole view inside the shadow,
    // or with false when the scene is closed on the way there.
    enter() {
      cancelDrag();
      spinX = spinY = 0;
      section.classList.remove('drifting');
      return new Promise(done => {
        fall = { done, quick: near > .2 };
        wake();
      });
    }
  };
  function stop() {
    if (signal.aborted) return;
    watch.disconnect();
    end.abort();
    settle(true);
    scene.hide();
    canvas.remove();
    reach.remove();
    letteringSize(false);
    box.style.opacity = '';
    words.removeAttribute('style');
    section.classList.remove('live');
    scene.show = scene.hide = () => {};
    scene.enter = undefined;
    free();
  }
  canvas.addEventListener('webglcontextlost', stop, { once: true });
  // The first view is ready before anybody sees it.
  fit();
  paint();
  return scene;
}
