import {applyScene, fixtures, scenePrompt, textureAt, textures} from "./relight-scene.js";
// Preview coordinates use the image center as origin, with +z pointing at the viewer.
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

export function surfaceDimensions(image, maxDimension = 420) {
  const width = image?.naturalWidth || 420;
  const height = image?.naturalHeight || 320;
  const scale = Math.min(1, maxDimension / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  return {w, h, sx: w / Math.max(w, h), sy: h / Math.max(w, h)};
}

export function prepareSurface(image, maxDimension = 420) {
  const dimensions = surfaceDimensions(image, maxDimension);
  const {w,h} = dimensions;
  const surface = {...dimensions,
    normals: new Float32Array(w * h * 3), depth: new Float32Array(w * h),
    base: new Uint8ClampedArray(w * h * 4), sphere: !image};
  let relief;
  if (image) {
    const buffer = document.createElement("canvas");
    buffer.width = w;
    buffer.height = h;
    const ctx = buffer.getContext("2d", {willReadFrequently: true});
    ctx.drawImage(image, 0, 0, w, h);
    surface.base = ctx.getImageData(0, 0, w, h).data;
    // Sample a smooth luminance field so individual pores and sensor noise do not become ridges.
    ctx.filter = "blur(" + Math.max(1, Math.min(w, h) / 85) + "px)";
    ctx.drawImage(image, 0, 0, w, h);
    const blurred = ctx.getImageData(0, 0, w, h).data;
    relief = new Float32Array(w * h);
    for (let p = 0; p < relief.length; p++) {
      const i = p * 4;
      relief[p] = (0.213 * blurred[i] + 0.715 * blurred[i+1] + 0.072 * blurred[i+2]) / 255;
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      const u = (2 * (x + 0.5) / w - 1) * surface.sx;
      const v = (2 * (y + 0.5) / h - 1) * surface.sy;
      let nx, ny, nz;
      if (image) {
        const left = relief[y * w + Math.max(0, x - 1)];
        const right = relief[y * w + Math.min(w - 1, x + 1)];
        const top = relief[Math.max(0, y - 1) * w + x];
        const bottom = relief[Math.min(h - 1, y + 1) * w + x];
        const slope = Math.max(w, h) * 0.023;
        nx = u * 0.22 - (right - left) * slope;
        ny = v * 0.22 - (bottom - top) * slope;
        nz = 1;
        surface.depth[p] = 0.09 * relief[p] - 0.11 * (u*u + v*v);
      } else {
        const radius = 0.52;
        nx = u / radius;
        ny = v / radius;
        const squared = nx*nx + ny*ny;
        const i = p * 4;
        const grey = squared <= 1 ? 177 : 30 + 8 * (1 - v);
        surface.base.set([grey, grey, grey, 255], i);
        if (squared > 1) continue;
        nz = Math.sqrt(1 - squared);
        surface.depth[p] = radius * (nz - 1);
      }
      const norm = Math.hypot(nx, ny, nz);
      surface.normals[p*3] = nx / norm;
      surface.normals[p*3+1] = ny / norm;
      surface.normals[p*3+2] = nz / norm;
    }
  }
  return surface;
}

function rgb(hex) {
  const value = parseInt(hex.slice(1), 16);
  return [value >> 16, (value >> 8) & 255, value & 255];
}

export function renderLights(surface, lights, ambient, frame, scene) {
  const {w, h, sx, sy, base, normals, depth, sphere} = surface;
  const lamps = lights.filter(light => light.power > 0 && light.enabled !== false).map(light => {
    const x = (2 * light.x - 1) * sx, y = (2 * light.y - 1) * sy, z = light.height / 100;
    const length = Math.max(0.001, Math.hypot(x,y,z));
    return {x,y,z, axisX:x/length, axisY:y/length, axisZ:z/length, type:light.type, texture:light.texture,soft:light.soft,
      cone:Math.cos((light.cone || 55)*Math.PI/360), strength:light.power/100, wrap:light.soft/190,
      color:rgb(light.color).map(value => (value/255)**2)};
  });
  const out = frame.data;
  const environment=rgb(scene?.ambientColor || "#ffffff").map(v=>(v/255)**2*(scene?.environment===false?0:ambient/100));
  for (let y = 0; y < h; y++) {
    const v = (2 * (y + 0.5) / h - 1) * sy;
    for (let x = 0; x < w; x++) {
      const p = y*w+x, i = p*4, n = p*3;
      out[i+3] = base[i+3];
      if (sphere && normals[n+2] === 0) {
        out[i] = out[i+1] = out[i+2] = base[i];
        continue;
      }
      const u = (2 * (x + 0.5) / w - 1) * sx;
      let red = environment[0], green = environment[1], blue = environment[2];
      for (const light of lamps) {
        const dx = light.x - u, dy = light.y - v, dz = light.z - depth[p];
        const d2 = dx*dx + dy*dy + dz*dz;
        const len = Math.sqrt(Math.max(0.0001, d2));
        const directional = light.type === "directional";
        const dot = directional
          ? light.axisX*normals[n] + light.axisY*normals[n+1] + light.axisZ*normals[n+2]
          : (dx*normals[n] + dy*normals[n+1] + dz*normals[n+2]) / len;
        const diffuse = clamp((dot + light.wrap) / (1 + light.wrap), 0, 1);
        let energy = 1.85 * light.strength * diffuse / (directional ? 1.5 : 0.65 + d2 + light.wrap * 0.4);
        if(light.texture && light.texture!=="none")energy*=textureAt(light.texture,u-light.x*.2,v-light.y*.2,light.soft);
        if (light.type === "spot") {
          const cosine = (dx*light.axisX+dy*light.axisY+dz*light.axisZ)/len;
          const edge = clamp((cosine-light.cone)/Math.max(.0001,(1-light.cone)*(.08+light.wrap)),0,1);
          energy *= edge*edge*(3-2*edge);
        }
        red += energy * light.color[0];
        green += energy * light.color[1];
        blue += energy * light.color[2];
      }
      out[i] = base[i] * Math.sqrt(red);
      out[i+1] = base[i+1] * Math.sqrt(green);
      out[i+2] = base[i+2] * Math.sqrt(blue);
    }
  }
  applyScene(frame,base,w,h,scene);
}

export function renderPhotoFrame(surface, { lights, ambient, scene, map }) {
  const frame = { data: new Uint8ClampedArray(surface.base.length) };
  renderLights(surface, lights, ambient, frame, scene);
  if (map) toLightMap(frame, surface.base);
  return frame.data;
}

// Photoshop Linear Light adds twice the layer's deviation from neutral gray.
export function toLightMap(frame, base) {
  const pixels = frame.data;
  for (let i = 0; i < pixels.length; i += 4) {
    for (let channel=0; channel<3; channel++) {
      pixels[i+channel] = 128 + Math.round((pixels[i+channel] - base[i+channel]) / 2);
    }
  }
}

const colors = {"中性白":"#ffffff","暖白":"#ffdfb5","冷白":"#d8ecff","金黄":"#ffc154","橙":"#ff8838",
  "红":"#ff3830","玫红":"#eb458e","紫":"#a067ff","蓝":"#446fff","青":"#43dbe9","绿":"#55c969","深灰":"#404040"};
function describeColor(hex) {
  const channels = rgb(hex);
  const distance = sample => rgb(sample).reduce((sum, v, i) => sum + (v - channels[i]) ** 2, 0);
  return Object.keys(colors).reduce((a, b) => distance(colors[a]) < distance(colors[b]) ? a : b);
}

export function compileLighting(lights, ambient, surface, scene) {
  const active = lights.filter(light => light.power > 0 && light.enabled !== false && light.color !== "#000000");
  const directions = ["右","右下","下","左下","左","左上","上","右上"];
  const lines = ["对输入原图进行摄影重打光，保留主体身份、姿态、构图、背景和材质纹理。以观者视角和画面中心为基准安排光源。"];
  const peak = Math.max(...active.map(l => l.power));
  for (const light of active) {
    const dx = (light.x * 2 - 1) * surface.sx;
    const dy = (light.y * 2 - 1) * surface.sy;
    const radius = Math.hypot(dx, dy);
    const direction = directions[(Math.round(Math.atan2(dy, dx) * 4 / Math.PI) + 8) % 8];
    const hemisphere = light.height < -3 ? "后方" : light.height > 3 ? "前方" : "平面";
    const position = radius < 0.09 ? "主体正" + hemisphere : "主体" + direction + "侧" + hemisphere;
    const angle = Math.round(Math.atan2(light.height / 100, radius) * 180 / Math.PI);
    const softness = light.soft >= 66 ? "大面积柔光，明暗过渡宽缓" : light.soft <= 30 ? "小面积硬光，阴影边缘清晰" : "中等柔光，阴影边缘适度过渡";
    const type = light.type === "spot" ? "聚光灯（光束角 " + (light.cone || 55) + "°，瞄准主体中心）" : light.type === "directional" ? "平行光" : "点光源";
    const fixture=fixtures[light.fixture || "daylight"];
    const horizontal=(Math.round(Math.atan2(dx,light.height/100)*180/Math.PI)+360)%360;
    const vertical=90-Math.round(Math.atan2(-dy,Math.hypot(dx,light.height/100))*180/Math.PI);
    lines.push(fixture[1]+"（"+fixture[2]+"），"+type+"，相机正前方为 0°，水平角 "+horizontal+"°，垂直角 "+vertical+"°（从正上方向下计），灯距 "+(Math.hypot(radius,light.height/100)*7).toFixed(1)+"。");
    if(light.colorMode==="temperature")lines.push("色温 "+light.kelvin+" K。");
    if(light.texture && light.texture!=="none")lines.push("用"+textures[light.texture]+"投影纹理调制这盏灯的受光区域。");
    lines.push("灯 " + light.id + (light.power === peak ? "（主光）" : "（辅光）") + "从" + position + "照向主体，灯位投影在画幅横向 " + Math.round(light.x*100) + "%、纵向 " + Math.round(light.y*100) + "%（自左上角计），与画面平面夹角约 " + angle + "°。使用" + describeColor(light.color) + "色光 " + light.color.toUpperCase() + "，设定强度 " + light.power + "%，" + softness + "。");
  }
  if (!active.length) lines.push("关闭所有定向灯，仅使用均匀的环境光。");
  lines.push("环境光强度 " + (scene?.environment===false?0:ambient) + "%。根据上述光向统一高光、反射与投影，保留自然的接触阴影。");
  if(scene)lines.push(scenePrompt(scene));
  return lines.join("\n");
}
