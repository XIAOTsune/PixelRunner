(function initGlowWebglPyramidBlurModule(global) {
  const modules = (global.PixelRunnerModules = global.PixelRunnerModules || {});

  const VERTEX_SHADER = `#version 300 es
    in vec2 aPosition;
    out vec2 vUv;
    void main() {
      vUv = aPosition * 0.5 + 0.5;
      gl_Position = vec4(aPosition, 0.0, 1.0);
    }
  `;

  const DOWNSAMPLE_SHADER = `#version 300 es
    precision highp float;
    uniform sampler2D uSource;
    uniform vec2 uTexel;
    uniform float uDesaturation;
    in vec2 vUv;
    out vec4 outColor;
    void main() {
      vec3 color = texture(uSource, vUv + vec2(-2.0, -2.0) * uTexel).rgb * 0.03125;
      color += texture(uSource, vUv + vec2( 0.0, -2.0) * uTexel).rgb * 0.0625;
      color += texture(uSource, vUv + vec2( 2.0, -2.0) * uTexel).rgb * 0.03125;
      color += texture(uSource, vUv + vec2(-2.0,  0.0) * uTexel).rgb * 0.0625;
      color += texture(uSource, vUv).rgb * 0.125;
      color += texture(uSource, vUv + vec2( 2.0,  0.0) * uTexel).rgb * 0.0625;
      color += texture(uSource, vUv + vec2(-2.0,  2.0) * uTexel).rgb * 0.03125;
      color += texture(uSource, vUv + vec2( 0.0,  2.0) * uTexel).rgb * 0.0625;
      color += texture(uSource, vUv + vec2( 2.0,  2.0) * uTexel).rgb * 0.03125;
      color += texture(uSource, vUv + vec2(-1.0, -1.0) * uTexel).rgb * 0.125;
      color += texture(uSource, vUv + vec2( 1.0, -1.0) * uTexel).rgb * 0.125;
      color += texture(uSource, vUv + vec2(-1.0,  1.0) * uTexel).rgb * 0.125;
      color += texture(uSource, vUv + vec2( 1.0,  1.0) * uTexel).rgb * 0.125;
      float gray = dot(color, vec3(0.2126, 0.7152, 0.0722));
      outColor = vec4(mix(color, vec3(gray), uDesaturation), 1.0);
    }
  `;

  const KAWASE_SHADER = `#version 300 es
    precision highp float;
    uniform sampler2D uSource;
    uniform vec2 uTexel;
    uniform float uOffset;
    in vec2 vUv;
    out vec4 outColor;
    void main() {
      vec2 offset = uTexel * uOffset;
      vec3 color =
        texture(uSource, vUv + vec2(-offset.x, -offset.y)).rgb +
        texture(uSource, vUv + vec2( offset.x, -offset.y)).rgb +
        texture(uSource, vUv + vec2(-offset.x,  offset.y)).rgb +
        texture(uSource, vUv + vec2( offset.x,  offset.y)).rgb +
        texture(uSource, vUv).rgb * 2.0;
      outColor = vec4(color / 6.0, 1.0);
    }
  `;

  const SCALE_SHADER = `#version 300 es
    precision highp float;
    uniform sampler2D uSource;
    uniform float uWeight;
    in vec2 vUv;
    out vec4 outColor;
    void main() {
      outColor = vec4(texture(uSource, vUv).rgb * uWeight, 1.0);
    }
  `;

  const UPSAMPLE_ADD_SHADER = `#version 300 es
    precision highp float;
    uniform sampler2D uBase;
    uniform sampler2D uAdd;
    uniform vec2 uBaseTexel;
    uniform float uWeight;
    in vec2 vUv;
    out vec4 outColor;
    void main() {
      vec3 base = texture(uBase, vUv + vec2(-1.0, -1.0) * uBaseTexel).rgb;
      base += texture(uBase, vUv + vec2( 0.0, -1.0) * uBaseTexel).rgb * 2.0;
      base += texture(uBase, vUv + vec2( 1.0, -1.0) * uBaseTexel).rgb;
      base += texture(uBase, vUv + vec2(-1.0,  0.0) * uBaseTexel).rgb * 2.0;
      base += texture(uBase, vUv).rgb * 4.0;
      base += texture(uBase, vUv + vec2( 1.0,  0.0) * uBaseTexel).rgb * 2.0;
      base += texture(uBase, vUv + vec2(-1.0,  1.0) * uBaseTexel).rgb;
      base += texture(uBase, vUv + vec2( 0.0,  1.0) * uBaseTexel).rgb * 2.0;
      base += texture(uBase, vUv + vec2( 1.0,  1.0) * uBaseTexel).rgb;
      outColor = vec4(base * 0.0625 + texture(uAdd, vUv).rgb * uWeight, 1.0);
    }
  `;

  const FULLSCREEN_TRIANGLE = new Float32Array([
    -1, -1,
     3, -1,
    -1,  3
  ]);

  function clamp01(value) {
    return Math.min(1, Math.max(0, value));
  }

  function createLayer(width, height) {
    return {
      width,
      height,
      r: new Float32Array(width * height),
      g: new Float32Array(width * height),
      b: new Float32Array(width * height)
    };
  }

  function compileShader(gl, type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const message = gl.getShaderInfoLog(shader) || "Unknown shader compile error";
      gl.deleteShader(shader);
      throw new Error(message);
    }
    return shader;
  }

  function createProgram(gl, fragmentSource) {
    const vertex = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
    const fragment = compileShader(gl, gl.FRAGMENT_SHADER, fragmentSource);
    const program = gl.createProgram();
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const message = gl.getProgramInfoLog(program) || "Unknown program link error";
      gl.deleteProgram(program);
      throw new Error(message);
    }
    return program;
  }

  function createTexture(gl, width, height, data = null, format = null) {
    const textureFormat = format || {
      internalFormat: gl.RGBA8,
      format: gl.RGBA,
      type: gl.UNSIGNED_BYTE
    };
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, textureFormat.internalFormat, width, height, 0, textureFormat.format, textureFormat.type, data);
    return texture;
  }

  function createTarget(gl, width, height, format = null) {
    const texture = createTexture(gl, width, height, null, format);
    const framebuffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      throw new Error("WebGL2 framebuffer is incomplete");
    }
    return { width, height, texture, framebuffer };
  }

  function sourceLayerToRgba8(layer) {
    const count = layer.width * layer.height;
    const data = new Uint8Array(count * 4);
    for (let pixel = 0, index = 0; pixel < count; pixel += 1, index += 4) {
      data[index] = Math.round(clamp01(layer.r[pixel]) * 255);
      data[index + 1] = Math.round(clamp01(layer.g[pixel]) * 255);
      data[index + 2] = Math.round(clamp01(layer.b[pixel]) * 255);
      data[index + 3] = 255;
    }
    return data;
  }

  function sourceLayerToFloat32(layer) {
    const count = layer.width * layer.height;
    const data = new Float32Array(count * 4);
    for (let pixel = 0, index = 0; pixel < count; pixel += 1, index += 4) {
      data[index] = Math.max(0, layer.r[pixel]);
      data[index + 1] = Math.max(0, layer.g[pixel]);
      data[index + 2] = Math.max(0, layer.b[pixel]);
      data[index + 3] = 1;
    }
    return data;
  }

  function rgba8ToLayer(data, width, height) {
    const out = createLayer(width, height);
    for (let pixel = 0, index = 0; pixel < out.r.length; pixel += 1, index += 4) {
      out.r[pixel] = data[index] / 255;
      out.g[pixel] = data[index + 1] / 255;
      out.b[pixel] = data[index + 2] / 255;
    }
    return out;
  }

  function rgbaFloatToLayer(data, width, height) {
    const out = createLayer(width, height);
    for (let pixel = 0, index = 0; pixel < out.r.length; pixel += 1, index += 4) {
      out.r[pixel] = Math.max(0, data[index]);
      out.g[pixel] = Math.max(0, data[index + 1]);
      out.b[pixel] = Math.max(0, data[index + 2]);
    }
    return out;
  }

  function resolveMipWeights(weights, count, lastMipMix = 1) {
    const out = [];
    const fallback = weights.length ? Math.max(0, Number(weights[weights.length - 1]) || 0) : 0.2;
    const finalMix = Math.max(0, Math.min(1, Number(lastMipMix) || 0));
    let total = 0;
    for (let index = 0; index < count; index += 1) {
      const value = Math.max(0, Number(weights[index]) || fallback) * (index === count - 1 ? finalMix : 1);
      out.push(value);
      total += value;
    }
    if (total <= 0.0001) return out.map(() => 1);
    const energyScale = Math.min(1.35, Math.max(0.75, total));
    const effectiveCount = Math.max(1, count - 1 + finalMix);
    const normalize = effectiveCount * energyScale / total;
    return out.map((value) => value * normalize);
  }

  class WebglPyramidBlurBackend {
    constructor() {
      this.canvas = document.createElement("canvas");
      this.gl = modules.glowGpuCapabilities.getWebgl2Context(this.canvas);
      if (!this.gl) throw new Error("WebGL2 is unavailable");
      this.allocatedTargets = null;
      this.programs = {
        downsample: createProgram(this.gl, DOWNSAMPLE_SHADER),
        kawase: createProgram(this.gl, KAWASE_SHADER),
        scale: createProgram(this.gl, SCALE_SHADER),
        upsampleAdd: createProgram(this.gl, UPSAMPLE_ADD_SHADER)
      };
      this.vertexBuffer = this.gl.createBuffer();
      this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.vertexBuffer);
      this.gl.bufferData(this.gl.ARRAY_BUFFER, FULLSCREEN_TRIANGLE, this.gl.STATIC_DRAW);
      this.framebuffer = this.gl.createFramebuffer();
      this.floatTargets = !!(
        this.gl.getExtension("EXT_color_buffer_float") &&
        this.gl.getExtension("OES_texture_float_linear")
      );
      this.targetFormat = this.floatTargets
        ? {
            internalFormat: this.gl.RGBA16F,
            format: this.gl.RGBA,
            type: this.gl.HALF_FLOAT
          }
        : null;
      this.sourceFloatFormat = this.floatTargets
        ? {
            internalFormat: this.gl.RGBA32F,
            format: this.gl.RGBA,
            type: this.gl.FLOAT
          }
        : null;
    }

    bindProgram(program) {
      const gl = this.gl;
      gl.useProgram(program);
      const positionLocation = gl.getAttribLocation(program, "aPosition");
      gl.bindBuffer(gl.ARRAY_BUFFER, this.vertexBuffer);
      gl.enableVertexAttribArray(positionLocation);
      gl.vertexAttribPointer(positionLocation, 2, gl.FLOAT, false, 0, 0);
    }

    bindTexture(program, name, texture, unit) {
      const gl = this.gl;
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.uniform1i(gl.getUniformLocation(program, name), unit);
    }

    renderTo(target) {
      const gl = this.gl;
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
      gl.viewport(0, 0, target.width, target.height);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    downsample(source, width, height, desaturation = 0) {
      const gl = this.gl;
      const target = createTarget(gl, Math.max(1, Math.floor(width / 2)), Math.max(1, Math.floor(height / 2)), this.targetFormat);
      if (this.allocatedTargets) this.allocatedTargets.push(target);
      const program = this.programs.downsample;
      this.bindProgram(program);
      gl.uniform1f(gl.getUniformLocation(program, "uDesaturation"), desaturation);
      this.bindTexture(program, "uSource", source, 0);
      gl.uniform2f(gl.getUniformLocation(program, "uTexel"), 1 / width, 1 / height);
      this.renderTo(target);
      return target;
    }

    kawase(sourceTarget, offset) {
      const gl = this.gl;
      const target = createTarget(gl, sourceTarget.width, sourceTarget.height, this.targetFormat);
      if (this.allocatedTargets) this.allocatedTargets.push(target);
      const program = this.programs.kawase;
      this.bindProgram(program);
      this.bindTexture(program, "uSource", sourceTarget.texture, 0);
      gl.uniform2f(gl.getUniformLocation(program, "uTexel"), 1 / sourceTarget.width, 1 / sourceTarget.height);
      gl.uniform1f(gl.getUniformLocation(program, "uOffset"), offset);
      this.renderTo(target);
      return target;
    }

    scale(sourceTarget, weight, width = sourceTarget.width, height = sourceTarget.height) {
      const gl = this.gl;
      const target = createTarget(gl, width, height, this.targetFormat);
      if (this.allocatedTargets) this.allocatedTargets.push(target);
      const program = this.programs.scale;
      this.bindProgram(program);
      this.bindTexture(program, "uSource", sourceTarget.texture, 0);
      gl.uniform1f(gl.getUniformLocation(program, "uWeight"), weight);
      this.renderTo(target);
      return target;
    }

    upsampleAdd(baseTarget, addTarget, weight) {
      const gl = this.gl;
      const target = createTarget(gl, addTarget.width, addTarget.height, this.targetFormat);
      if (this.allocatedTargets) this.allocatedTargets.push(target);
      const program = this.programs.upsampleAdd;
      this.bindProgram(program);
      this.bindTexture(program, "uBase", baseTarget.texture, 0);
      this.bindTexture(program, "uAdd", addTarget.texture, 1);
      gl.uniform2f(gl.getUniformLocation(program, "uBaseTexel"), 1 / baseTarget.width, 1 / baseTarget.height);
      gl.uniform1f(gl.getUniformLocation(program, "uWeight"), weight);
      this.renderTo(target);
      return target;
    }

    buildMultiScaleGlow(sourceLayer, params) {
      if (!this.floatTargets) {
        throw new Error("WebGL2 glow blur requires float render targets");
      }
      const optics = params && params.blur && params.blur.optics ? params.blur.optics : {};
      const mode = String(optics.mode || "soft");
      if (mode === "starburst") throw new Error("Cross-Star is CPU-only; use the shared CPU geometry path");
      const opticalSource = mode === "anamorphic" ? modules.glowPyramidBlur.buildOpticalSourceLayer(sourceLayer, params) : null;
      const blurSource = opticalSource ? opticalSource.layer : sourceLayer;
      const activeRatio = opticalSource ? opticalSource.activeRatio : 1;
      const width = blurSource.width;
      const height = blurSource.height;
      const radiusRatio = Math.max(0, Math.min(1, Number(params.radius) / 240 || 0));
      const mipCount = Math.max(2, Math.min(7, Math.floor(Number(params.blur.mipCount) || Math.round(3 + radiusRatio * 4))));
      const weights = Array.isArray(params.blur.mipWeights) && params.blur.mipWeights.length
        ? params.blur.mipWeights.slice(0, 7)
        : [0.52, 0.86, 0.72, 0.46, 0.28, 0.16, 0.1];
      while (weights.length < 7) weights.push(weights[weights.length - 1] || 0.2);

      const gl = this.gl;
      this.canvas.width = width;
      this.canvas.height = height;
      gl.disable(gl.BLEND);
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.SCISSOR_TEST);
      this.allocatedTargets = [];

      const currentTexture = this.floatTargets
        ? createTexture(gl, width, height, sourceLayerToFloat32(blurSource), this.sourceFloatFormat)
        : createTexture(gl, width, height, sourceLayerToRgba8(blurSource));
      try {
        let current = { width, height, texture: currentTexture, framebuffer: null };
        const levels = [];

        for (let index = 0; index < mipCount; index += 1) {
          if (current.width <= 1 && current.height <= 1) break;
          current = this.downsample(current.texture, current.width, current.height, index ? params.blur.scatterDesaturation : 0);
          levels.push(current);
        }

        const effectiveWeights = resolveMipWeights(
          weights,
          levels.length,
          levels.length === mipCount ? params.blur.lastMipMix : 1
        );
        let combined = levels.length
          ? this.scale(levels[levels.length - 1], effectiveWeights[levels.length - 1])
          : current;
        for (let index = levels.length - 2; index >= 0; index -= 1) {
          combined = this.upsampleAdd(combined, levels[index], effectiveWeights[index]);
        }

        const finalTarget = this.scale(combined, Number(params.blur.pyramidWeight) || 1, width, height);
        gl.bindFramebuffer(gl.FRAMEBUFFER, finalTarget.framebuffer);
        let glowLayer;
        if (this.floatTargets) {
          const pixels = new Float32Array(width * height * 4);
          gl.readPixels(0, 0, width, height, gl.RGBA, gl.FLOAT, pixels);
          glowLayer = rgbaFloatToLayer(pixels, width, height);
        } else {
          const pixels = new Uint8Array(width * height * 4);
          gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
          glowLayer = rgba8ToLayer(pixels, width, height);
        }

        if (opticalSource) modules.glowPyramidBlur.applyAnamorphicStreaks(glowLayer, opticalSource, optics);
        return {
          glowLayer,
          levels: { mips: levels.map((level) => ({ width: level.width, height: level.height })), activeRatio },
          backend: "webgl2"
        };
      } finally {
        gl.deleteTexture(currentTexture);
        const targets = this.allocatedTargets || [];
        for (let index = 0; index < targets.length; index += 1) {
          gl.deleteTexture(targets[index].texture);
          gl.deleteFramebuffer(targets[index].framebuffer);
        }
        this.allocatedTargets = null;
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.bindTexture(gl.TEXTURE_2D, null);
      }
    }
  }

  let backend = null;

  function getBackend() {
    if (!modules.glowGpuCapabilities || !modules.glowGpuCapabilities.canUseWebgl2()) {
      throw new Error("WebGL2 glow backend is unavailable");
    }
    if (!backend) backend = new WebglPyramidBlurBackend();
    return backend;
  }

  function buildMultiScaleGlow(sourceLayer, params) {
    if (!sourceLayer || !sourceLayer.width || !sourceLayer.height) {
      throw new Error("Glow source layer is invalid");
    }
    if (!modules.glowGpuCapabilities.canUseWebgl2(sourceLayer.width, sourceLayer.height)) {
      throw new Error("Image exceeds WebGL2 texture limits");
    }
    return getBackend().buildMultiScaleGlow(sourceLayer, params);
  }

  function reset() {
    modules.glowGpuCapabilities.releaseBackend(backend);
    backend = null;
  }

  modules.glowWebglPyramidBlur = {
    buildMultiScaleGlow,
    reset
  };
})(window);
