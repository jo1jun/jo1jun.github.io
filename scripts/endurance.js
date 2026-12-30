// © 2026 Wonjun Jo. All rights reserved. Please do not copy without permission.
// The hub is unique; the same three-bay section forms each quarter of the ring.
// One packed vertex: position (3 x i16), normal (3 x i8), pad, color + metal (4 x u8).
export async function createShip(host, onLoss) {
  if (!('DecompressionStream' in window)) return;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = matchMedia('(max-width: 820px)').matches ? 160 : 240;
  const gl = canvas.getContext('webgl', { alpha: true, antialias: true, powerPreference: 'low-power' });
  if (!gl) return;

  const res = await fetch(new URL('../images/endurance.mesh?v=20261224-2', import.meta.url));
  if (!res.ok) return;
  const bytes = await new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  const hub = new DataView(bytes).getUint32(0, true);
  const quarter = (bytes.byteLength - 4) / 14 - hub;
  if (!hub || !(quarter > 0) || hub % 3 || quarter % 3) return;

  const program = gl.createProgram();
  function compile(type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  compile(gl.VERTEX_SHADER, `
    attribute vec3 position, normal;
    attribute vec4 material;
    uniform vec2 roll, pitch, yaw;
    varying vec3 light;

    vec2 turn(vec2 v, vec2 angle) {
      return vec2(v.x * angle.x - v.y * angle.y, v.x * angle.y + v.y * angle.x);
    }

    vec3 attitude(vec3 v) {
      v.xy = turn(v.xy, roll);
      v.yz = turn(v.yz, pitch);
      v.zx = turn(v.zx, yaw);
      return v;
    }

    void main() {
      vec3 p = attitude(position);
      vec3 n = normalize(attitude(normal));
      vec3 sun = normalize(vec3(-0.62, 0.78, 0.58));
      vec3 earth = normalize(vec3(0.75, -0.4, -0.36));
      vec3 key = vec3(1.42, 1.26, 1.06) * max(0.0, dot(n, sun));
      vec3 fill = vec3(0.39, 0.61, 0.94) * max(0.0, dot(n, earth));
      vec3 base = material.rgb * (vec3(0.17, 0.21, 0.28) + key + fill);
      float glint = pow(max(0.0, dot(n, normalize(sun + vec3(0,0,1)))), 26.0);
      float edge = pow(1.0 - abs(n.z), 3.0);
      float occlusion = smoothstep(0.44, 0.68, length(position.xy));
      base *= mix(0.83, 1.0, occlusion);
      base += vec3(1.0, 0.94, 0.79) * glint * (0.24 + material.a);
      base += material.a * vec3(0.12,0.19,0.28) * edge;
      light = sqrt(material.a > 0.99 ? material.rgb * 2.0 : base);
      gl_Position = vec4(p.xy, -p.z * 0.75, 1.03 - 0.11 * p.z);
    }
  `);
  compile(gl.FRAGMENT_SHADER, `
    precision mediump float;
    varying vec3 light;
    void main() { gl_FragColor = vec4(light, 1.0); }
  `);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return;
  gl.useProgram(program);
  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.CULL_FACE);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Uint8Array(bytes, 4), gl.STATIC_DRAW);
  function attribute(name, count, type, offset) {
    const location = gl.getAttribLocation(program, name);
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, count, type, true, 14, offset);
  }
  attribute('position', 3, gl.SHORT, 0);
  attribute('normal', 3, gl.BYTE, 6);
  attribute('material', 4, gl.UNSIGNED_BYTE, 10);
  const roll = gl.getUniformLocation(program, 'roll');
  const pitch = gl.getUniformLocation(program, 'pitch');
  const yaw = gl.getUniformLocation(program, 'yaw');
  canvas.addEventListener('webglcontextlost', () => {
    canvas.remove();
    onLoss();
  }, { once: true });
  if (gl.isContextLost()) return;
  host.append(canvas);
  return (spin, tiltX, tiltY) => {
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.uniform2f(pitch, Math.cos(tiltX), Math.sin(tiltX));
    gl.uniform2f(yaw, Math.cos(tiltY), Math.sin(tiltY));
    for (let i = 0; i < 4; i++) {
      const angle = spin + i * Math.PI / 2;
      gl.uniform2f(roll, Math.cos(angle), Math.sin(angle));
      gl.drawArrays(gl.TRIANGLES, i === 0 ? 0 : hub, i === 0 ? hub + quarter : quarter);
    }
  };
}
