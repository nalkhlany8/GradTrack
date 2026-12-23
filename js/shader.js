/* GradTrack AI - shader.js
   خلفية WebGL / GLSL تفاعلية (Canvas رئيسي + Canvas المختبر) بثلاثة أنماط:
   aurora / plasma / cybergrid — يتغير الطيف مع نسبة إنجاز المشروع وحركة المؤشر */
(function () {
  'use strict';

  var VERT_SRC = [
    'attribute vec2 aPosition;',
    'varying vec2 vUv;',
    'void main() {',
    '  vUv = aPosition * 0.5 + 0.5;',
    '  gl_Position = vec4(aPosition, 0.0, 1.0);',
    '}'
  ].join('\n');

  var FRAG_SRC = [
    'precision highp float;',
    'varying vec2 vUv;',
    'uniform vec2 uResolution;',
    'uniform float uTime;',
    'uniform vec2 uMouse;',
    'uniform float uProgress;',
    'uniform float uIntensity;',
    'uniform int uPreset;',
    '',
    'float hash(vec2 p) {',
    '  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);',
    '}',
    'float noise(vec2 p) {',
    '  vec2 i = floor(p);',
    '  vec2 f = fract(p);',
    '  vec2 u = f * f * (3.0 - 2.0 * f);',
    '  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),',
    '             mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);',
    '}',
    'float fbm(vec2 p) {',
    '  float v = 0.0;',
    '  float a = 0.5;',
    '  for (int i = 0; i < 5; i++) {',
    '    v += a * noise(p);',
    '    p *= 2.03;',
    '    a *= 0.5;',
    '  }',
    '  return v;',
    '}',
    'vec3 palette(float t) {',
    '  vec3 low  = vec3(0.45, 0.10, 0.24);',
    '  vec3 mid  = vec3(0.05, 0.28, 0.58);',
    '  vec3 high = vec3(0.05, 0.78, 0.56);',
    '  vec3 col = mix(low, mid, smoothstep(0.0, 0.5, t));',
    '  col = mix(col, high, smoothstep(0.5, 1.0, t));',
    '  return col;',
    '}',
    'void main() {',
    '  vec2 uv = vUv * 2.0 - 1.0;',
    '  uv.x *= uResolution.x / max(uResolution.y, 1.0);',
    '  vec2 m = uMouse;',
    '  float t = uTime;',
    '  vec3 col = vec3(0.015, 0.03, 0.07);',
    '  if (uPreset == 0) {',
    '    float n = fbm(uv * 1.6 + vec2(t * 0.08, -t * 0.05) + m * 0.6);',
    '    float n2 = fbm(uv * 3.2 - vec2(t * 0.06, t * 0.04) + n * 1.8);',
    '    float wave = sin(uv.x * 1.8 + uv.y * 2.4 + n * 5.0 - t * 0.7) * 0.5 + 0.5;',
    '    float glow = pow(clamp(1.0 - abs(uv.y + (n - 0.5) * 1.2), 0.0, 1.0), 3.0);',
    '    float tt = clamp(uProgress * 0.75 + wave * 0.35 + n2 * 0.25 - 0.08, 0.0, 1.0);',
    '    col = palette(tt);',
    '    col *= (0.35 + glow * 0.9 + wave * 0.35);',
    '    col += vec3(0.10, 0.50, 0.45) * pow(n2, 3.0) * 1.4;',
    '    float star = step(0.998, hash(floor(uv * 90.0) + floor(t * 0.7)));',
    '    col += star * 0.35;',
    '  } else if (uPreset == 1) {',
    '    vec2 p = uv * 1.4 + m * 0.8;',
    '    float v = sin(p.x * 2.2 + t * 0.8) + sin(p.y * 2.6 - t * 0.6)',
    '            + sin((p.x + p.y) * 1.7 + t * 0.5)',
    '            + sin(length(p - m) * 3.5 - t * 1.2);',
    '    float tt = clamp(v * 0.12 + 0.5 + uProgress * 0.25, 0.0, 1.0);',
    '    col = palette(tt) * (0.45 + abs(v) * 0.18);',
    '    col += vec3(0.05, 0.20, 0.25) * pow(abs(sin(p.x * 4.0 - t)), 8.0) * 0.6;',
    '  } else {',
    '    vec2 p = vec2(uv.x * 2.0, uv.y * 3.0 - t * 0.25);',
    '    vec2 g = abs(fract(p) - 0.5);',
    '    float line = 1.0 - smoothstep(0.42, 0.5, max(g.x, g.y));',
    '    float horizon = exp(-abs(uv.y + 0.15) * 4.0);',
    '    float scan = pow(0.5 + 0.5 * sin(uv.x * 14.0 - t * 2.0), 6.0) * 0.25;',
    '    col = vec3(0.01, 0.03, 0.08) + vec3(0.05, 0.45, 0.55) * line * (0.35 + uProgress * 0.8);',
    '    col += vec3(0.10, 0.70, 0.50) * horizon * 0.35;',
    '    col += vec3(0.90, 0.30, 0.50) * scan * horizon;',
    '  }',
    '  col *= uIntensity;',
    '  float vig = 1.0 - dot(uv * 0.35, uv * 0.35);',
    '  col *= clamp(vig, 0.55, 1.0);',
    '  gl_FragColor = vec4(col, 1.0);',
    '}'
  ].join('\n');

  var PRESETS = { aurora: 0, plasma: 1, cybergrid: 2 };
  var state = {
    preset: 0,
    speed: 1.0,
    intensity: 1.0,
    time: 0,
    progress: 0,
    targetProgress: 0,
    mouseX: 0,
    mouseY: 0,
    targetMouseX: 0,
    targetMouseY: 0
  };
  var instances = [];

  function compile(gl, type, src) {
    var sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      console.warn('Shader compile error:', gl.getShaderInfoLog(sh));
      gl.deleteShader(sh);
      return null;
    }
    return sh;
  }

  function createInstance(canvas, isBackground) {
    if (!canvas) return;
    var gl = canvas.getContext('webgl', { alpha: false, antialias: false, depth: false, stencil: false });
    if (!gl) {
      gl = canvas.getContext('experimental-webgl');
    }
    if (!gl) {
      canvas.style.background = 'linear-gradient(135deg, #0b1220, #0e3a4a 55%, #083b34)';
      return;
    }
    var vs = compile(gl, gl.VERTEX_SHADER, VERT_SRC);
    var fs = compile(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
    if (!vs || !fs) return;
    var prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      console.warn('Shader link error:', gl.getProgramInfoLog(prog));
      return;
    }
    var buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    var loc = gl.getAttribLocation(prog, 'aPosition');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

    instances.push({
      canvas: canvas,
      gl: gl,
      prog: prog,
      isBackground: isBackground,
      cssW: 0,
      cssH: 0,
      uniforms: {
        uResolution: gl.getUniformLocation(prog, 'uResolution'),
        uTime: gl.getUniformLocation(prog, 'uTime'),
        uMouse: gl.getUniformLocation(prog, 'uMouse'),
        uProgress: gl.getUniformLocation(prog, 'uProgress'),
        uIntensity: gl.getUniformLocation(prog, 'uIntensity'),
        uPreset: gl.getUniformLocation(prog, 'uPreset')
      }
    });
  }

  function ensureSize(inst) {
    var w = inst.canvas.clientWidth;
    var h = inst.canvas.clientHeight;
    if (!w || !h) return false;
    if (w === inst.cssW && h === inst.cssH && inst.canvas.width > 0) return true;
    var dpr = Math.min(window.devicePixelRatio || 1, inst.isBackground ? 1.25 : 1.75);
    inst.canvas.width = Math.round(w * dpr);
    inst.canvas.height = Math.round(h * dpr);
    inst.cssW = w;
    inst.cssH = h;
    return true;
  }

  function draw(inst) {
    var gl = inst.gl;
    gl.viewport(0, 0, inst.canvas.width, inst.canvas.height);
    gl.useProgram(inst.prog);
    gl.uniform2f(inst.uniforms.uResolution, inst.canvas.width, inst.canvas.height);
    gl.uniform1f(inst.uniforms.uTime, state.time);
    gl.uniform2f(inst.uniforms.uMouse, state.mouseX, -state.mouseY);
    gl.uniform1f(inst.uniforms.uProgress, state.progress);
    gl.uniform1f(inst.uniforms.uIntensity, state.intensity);
    gl.uniform1i(inst.uniforms.uPreset, state.preset);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  var lastTs = 0;
  function loop(ts) {
    if (!lastTs) lastTs = ts;
    var dt = Math.min((ts - lastTs) / 1000, 0.05);
    lastTs = ts;
    state.time += dt * state.speed;
    state.progress += (state.targetProgress - state.progress) * 0.04;
    state.mouseX += (state.targetMouseX - state.mouseX) * 0.06;
    state.mouseY += (state.targetMouseY - state.mouseY) * 0.06;
    instances.forEach(function (inst) {
      if (ensureSize(inst)) draw(inst);
    });
    window.requestAnimationFrame(loop);
  }

  function setPreset(name) {
    if (Object.prototype.hasOwnProperty.call(PRESETS, name)) {
      state.preset = PRESETS[name];
    }
  }

  function init() {
    createInstance(document.getElementById('bgShaderCanvas'), true);
    createInstance(document.getElementById('studioShaderCanvas'), false);

    var viewer = document.getElementById('shaderSourceViewer');
    if (viewer) viewer.textContent = FRAG_SRC;

    var presetSelect = document.getElementById('shaderPresetSelect');
    if (presetSelect) {
      setPreset(presetSelect.value);
      presetSelect.addEventListener('change', function () { setPreset(presetSelect.value); });
    }

    var speedRange = document.getElementById('shaderSpeedRange');
    var speedVal = document.getElementById('shaderSpeedVal');
    if (speedRange) {
      speedRange.addEventListener('input', function () {
        state.speed = parseFloat(speedRange.value) || 1;
        if (speedVal) speedVal.textContent = state.speed.toFixed(1);
      });
    }

    var intensityRange = document.getElementById('shaderIntensityRange');
    var intensityVal = document.getElementById('shaderIntensityVal');
    if (intensityRange) {
      intensityRange.addEventListener('input', function () {
        state.intensity = parseFloat(intensityRange.value) || 1;
        if (intensityVal) intensityVal.textContent = state.intensity.toFixed(1);
      });
    }

    window.addEventListener('pointermove', function (e) {
      state.targetMouseX = (e.clientX / Math.max(window.innerWidth, 1)) * 2 - 1;
      state.targetMouseY = (e.clientY / Math.max(window.innerHeight, 1)) * 2 - 1;
    }, { passive: true });

    window.requestAnimationFrame(loop);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  window.GTShader = {
    setProgress: function (pct) {
      var p = Number(pct);
      if (isNaN(p)) p = 0;
      state.targetProgress = Math.max(0, Math.min(100, p)) / 100;
    },
    setPreset: setPreset,
    setSpeed: function (v) { var n = parseFloat(v); if (!isNaN(n)) state.speed = n; },
    setIntensity: function (v) { var n = parseFloat(v); if (!isNaN(n)) state.intensity = n; },
    getSource: function () { return FRAG_SRC; }
  };
})();
