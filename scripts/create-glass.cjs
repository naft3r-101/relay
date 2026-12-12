'use strict';

// Regenerate the two startup assets with Edge and Sharp (offline build tools
// only). Install Sharp separately with npm install --no-save sharp@0.35.6
// and run node scripts/create-glass.cjs [output-directory].
const { chromium } = require('playwright-core');
const sharp = require('sharp');
const fs = require('node:fs');
const path = require('node:path');

const output = path.resolve(process.argv[2] || path.join(__dirname, '..', 'assets'));
const width = 784;
// Sample at 60 Hz until the highlight passes, then hold the last few poses.
const times = [...Array.from({ length: 68 }, (_, i) => i), 69, 71, 73, 76, 80, 90];
const shader = fs.readFileSync(path.join(__dirname, 'relay-glass.frag'), 'utf8');

function pose(id, t) {
  // Back lands first. The front travels a slightly longer arc and settles last.
  const u = Math.max(0, Math.min(1, (t - .19 - id * .092) / .62));
  const close = u*u*u*(10 + u*(-15 + 6*u));
  const bounce = Math.max(0, t - .72 - .092*id);
  const open = 1 - close - .046 * Math.sin(22*bounce) * Math.exp(-10*bounce);
  const arc = Math.sin(Math.PI * close);
  const x = 1 - id;
  const tilt = Math.sin(6*t + id * 1.4);
  const y = [.055, .205, .005][id];
  return {
    center: [
      x*(.232 + (1.25 + .045*tilt)*open),
      .101 + x*.244 + (y - .101 - x*.244 + .08*tilt)*open + x*.148*arc,
      -.42*x - .53*x*open
    ],
    angles: [
      ([-.19, .17, -.11][id] + .12*tilt)*open + .14*arc,
      ([-.64, -.28, .56][id] - x*.4*Math.cos(t*6.2) + .14*tilt)*open - x*.18*arc,
      [-.22, .085, .21][id]*open + .09*tilt*open - x*.065*arc
    ],
    size: 1 - [.19,.16,.11][id]*open + .044*arc
  };
}

async function render() {
  const browser = await chromium.launch({ channel: 'msedge' });
  try {
    fs.mkdirSync(output, { recursive: true });
    const page = await browser.newPage();
    await page.evaluate(shader => {
      const height = 512;
      const canvas = document.createElement('canvas');
      const h = canvas.height = height*2;
      const w = canvas.width = h*2;
      const gl = canvas.getContext('webgl2', { premultipliedAlpha: false, antialias: false });
      if (!gl) throw Error('Rendering the glass logo requires WebGL 2.');
      const program = gl.createProgram();
      function attach(type, source) {
        const s = gl.createShader(type);
        gl.shaderSource(s, source);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s));
        gl.attachShader(program, s);
      }
      attach(gl.VERTEX_SHADER, '#version 300 es\nvoid main(){gl_Position=vec4(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.,0.,1.);}');
      attach(gl.FRAGMENT_SHADER, shader);
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
      gl.useProgram(program);
      const location = (name) => gl.getUniformLocation(program, name);
      gl.uniform2f(location('resolution'),w,h);
      const targets = Array.from({ length: 3 }, () => {
        const texture = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        const buffer = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
        return { texture, buffer };
      });
      const result = document.createElement('canvas');
      result.width = height*2;
      result.height = height;
      const ctx = result.getContext('2d');
      ctx.imageSmoothingQuality = 'high';
      window.frame = ({ t, poses }) => {
        gl.uniform1f(location('time'), t);
        poses.forEach(({ center, angles, size }, i) => {
          const next = poses[i+1] || poses[i];
          gl.uniform1i(location('layer'), i);
          gl.uniform3fv(location('center'), center);
          gl.uniform3fv(location('angles'), angles);
          gl.uniform1f(location('size'), size);
          gl.uniform3fv(location('nextCenter'), next.center);
          gl.uniform3fv(location('nextAngles'), next.angles);
          gl.uniform1f(location('nextSize'), next.size);
          gl.bindTexture(gl.TEXTURE_2D, targets[i].texture);
          gl.bindFramebuffer(gl.FRAMEBUFFER, targets[i+1]?.buffer || null);
          gl.drawArrays(gl.TRIANGLES,0,3);
        });
        ctx.clearRect(0,0,result.width,result.height);
        ctx.drawImage(canvas,0,0,result.width,result.height);
        return result.toDataURL().split(',')[1];
      };
    }, shader);
    const frames = [];
    for (const n of times) {
      const t = n / 60;
      const image = await page.evaluate(args => window.frame(args), { t, poses: [0, 1, 2].map(i => pose(i, t)) });
      const frame = await sharp(Buffer.from(image, 'base64')).resize(width).ensureAlpha().raw().toBuffer();
      // Quantize just the alpha channel so the translucent faces compress well.
      for (let i = 3; i < frame.length; i += 4) frame[i] = Math.round(frame[i] / 17) * 17;
      frames.push(frame);
    }
    const ms = n => Math.round(n * 1000 / 60);
    const delay = times.map((n, i) => ms(times[i + 1] ?? n + 1) - ms(n));
    const raw = { width, height: width / 2, channels: 4 };
    const strip = { ...raw, pageHeight: raw.height, height: raw.height * frames.length };
    await sharp(Buffer.concat(frames), { raw: strip })
      .webp({ quality: 82, alphaQuality: 45, loop: 1, delay })
      .toFile(path.join(output, 'relay-intro.webp'));
    await sharp(frames.at(-1), { raw }).webp({ quality: 93 }).toFile(path.join(output, 'relay-glass.webp'));
  } finally {
    await browser.close();
  }
}

render().catch(error => { console.error(error); process.exitCode = 1; });
