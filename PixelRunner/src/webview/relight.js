import { createPhotoQueue } from "./relight-photo.js";
import photoWorker from "./relight-photo.worker.js";
import { loadRelightMeshes } from "./relight-preview.js";
import {surfaceDimensions, prepareSurface, renderLights, compileLighting, toLightMap} from "./relight-render.js";
import {modelNames} from "./relight-model-preview.js";
import {createRig, coordinates, setCoordinates, drawPresetThumbnails} from "./relight-rig.js";
import {stageBlobForPlacement} from "./placement-transfer.js";
import {fixtures, textures, sceneDefaults, weatherNames, renderNames, kelvinColor} from "./relight-scene.js";

export function bindRelight() {
  const modules = window.PixelRunnerModules;
  const workspace = modules.workspace;
  const $ = suffix => document.getElementById("relight" + suffix);
  const dialog = $("Dialog");
  const canvas = $("Canvas");
  const ctx = canvas.getContext("2d");
  let surface, sourceAsset, requestId = 0, drawRequest = 0, nextLight = 1;
  let sourceKind = "default", loadedFromField, manual = false, ambient = 32, selected, dragging;
  let imageInputs = [], promptInputs = [];
  const lastApplied = new Map();
  const lights = [];
  let scene={...sceneDefaults};
  let view="rig", modelId="head", modelEdited=false;
  let sourceImage = null, writing = false;
  let pendingPresets = [], stopPresets;
  let modelRequest = 0, modelReady = false;
  const rig = createRig($("Rig"), {canRender:()=>dialog.open && modelReady, getLights:()=>lights, getSurface:()=>surface, getModel:()=>modelId,
    getSelected:()=>selected, getAmbient:()=>ambient,getScene:()=>scene,
    onSelect:light=>{selected=light;syncControls();rig.draw();},
    onMove:()=>{updateHandles();syncControls();refresh();}});
  const clamp = value => Math.max(0, Math.min(1, value));
  const status = value => { $("Status").textContent = value; };

  function sizeStage() {
    if (!surface || !dialog.open) return;
    const viewport = $("Stage").parentElement;
    const ratio = Math.min(viewport.clientWidth / surface.w, viewport.clientHeight / surface.h);
    $("Stage").style.width = surface.w * ratio + "px";
    $("Stage").style.height = surface.h * ratio + "px";
  }
  new ResizeObserver(sizeStage).observe($("Stage").parentElement);

  const photo = createPhotoQueue(photoWorker, (source, map, pixels) => {
    if (dialog.open && surface === source && view === (map ? "map" : "photo")) {
      ctx.putImageData(new ImageData(pixels, source.w, source.h), 0, 0);
    }
  });
  function scheduleDraw() {
    if (!dialog.open) return;
    if (view === "rig") return rig.requestDraw();
    if (drawRequest) return;
    drawRequest = requestAnimationFrame(() => {
      drawRequest = 0;
      if (!dialog.open || !surface) return;
      if(view==="rig") return;
      if (view === "original") {
        ctx.putImageData(new ImageData(surface.base, surface.w, surface.h), 0, 0);
      } else {
        photo.request(surface, {
          lights: lights.map(light => ({ ...light })), ambient, scene: { ...scene }, map: view === "map"
        });
      }
    });
  }
  function compile() {
    $("Prompt").value = compileLighting(lights, ambient, surface,scene);
    manual = false;
  }
  function refresh({keepPreset=false}={}) {
    if(!keepPreset) $("QuickPresets").querySelector('[aria-pressed="true"]')?.setAttribute("aria-pressed","false");
    if (!surface) return;
    if (!manual) compile();
    else status("已保留手动修改的提示词。点击「按灯位重新生成」可更新灯光描述。");
    scheduleDraw();
  }
  function useSurface(image, asset, name, kind) {
    // Angles in the rig stay fixed when switching between a portrait and a landscape.
    const vectors = surface && lights.map(light=>coordinates(light,surface));
    // The model-only view needs the original coordinate ratios, not a
    // synthetic photo, normal map or depth field.
    surface = image ? prepareSurface(image) : surfaceDimensions(null);
    vectors?.forEach((v,i)=>setCoordinates(lights[i],surface,v.azimuth,v.elevation,v.distance));
    sourceImage = image;
    canvas.width = surface.w;
    canvas.height = surface.h;
    photo.dispose();
    sourceAsset = asset;
    sourceKind = kind;
    $("Source").title = $("Source").textContent = name;
    $("Export").disabled = !asset;
    $("Place").disabled = !(asset?.documentId || asset?.document?.documentId);
    view = !image || kind==="workspace" && view==="rig" ? "rig" : "photo";
    showView();
    syncControls();
    updateHandles();
    sizeStage();
    refresh({keepPreset:true});
  }
  function drawHandles() {
    $("Handles").replaceChildren();
    $("Select").replaceChildren();
    for (const light of lights) {
      const label = "灯 " + light.id;
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = label;
      button.onclick = () => { selected=light; syncControls(); scheduleDraw(); };
      $("Select").append(button);
      const handle = document.createElement("button");
      handle.type = "button";
      handle.textContent = light.id;
      handle.dataset.id = light.id;
      handle.setAttribute("aria-label", "移动" + label);
      $("Handles").append(handle);
      positionHandle(handle, light);
    }
    syncControls();
  }
  function positionHandle(handle, light) {
    handle.style.left = clamp(light.x) * 100 + "%";
    handle.style.top = clamp(light.y) * 100 + "%";
    handle.style.opacity = light.enabled===false ? ".48" : "1";
    handle.style.setProperty("--light-color", light.color);
  }
  function updateHandles() {
    for(const el of $("Handles").children) {
      const light=lights.find(item=>item.id===Number(el.dataset.id));
      if(light)positionHandle(el,light);
    }
  }
  function showView() {
    if (view === "rig" || view === "original") photo.dispose();
    for(const button of $("View").children) {
      button.setAttribute("aria-pressed",String(button.dataset.view===view));
      button.disabled=!sourceImage && button.dataset.view!=="rig";
      button.title=button.disabled ? "请先打开图片或读取画布" : "";
    }
    $("Rig").hidden = view!=="rig";
    if(view!=="rig")rig.dispose();
    $("Stage").hidden = view==="rig";
    $("Handles").hidden = view!=="photo";
    $("Home").hidden = view!=="rig";
    $("Model").hidden = $("Direction").hidden = view!=="rig";
    $("Sphere").hidden = !sourceAsset;
    $("Source").hidden = !sourceAsset;
    $("ViewHint").textContent = {
      rig:"拖编号调灯位 · 拖空白转视角 · 滚轮缩放",
      photo:"拖编号调灯位 · 表面起伏由照片明暗估算",
      map:"中性灰保持原色，用线性光叠加可调整光影。",
      original:"当前显示原图，切换到光照效果可对比。"
    }[view];
    $("Apply").textContent = canApply() ? "填入工作台" : "复制提示词";
    sizeStage();scheduleDraw();
  }
  for(const button of $("View").children) {
    button.onclick=()=>{view=button.dataset.view;showView();};
  }
  $("Home").onclick=()=>rig.reset();
  function selectModel(id) {
    if(!Object.hasOwn(modelNames,id))return;
    modelId=id;$("Model").value=id;
    scheduleDraw();
  }
  for(const [id,label] of Object.entries(modelNames))$("Model").add(new Option(label,id));
  const modelKey="pixelrunner.relight.previewModel.v1";
  $("Model").onchange=()=>{
    modelEdited=true;selectModel($("Model").value);
    modules.runtime.storageSetItem(modelKey,modelId).catch(()=>{});
  };
  modules.runtime.storageGetItem(modelKey).then(id=>{if(!modelEdited)selectModel(id);}).catch(()=>{});
  const uiRange=(id,value)=>{
    $(id).value=value;
    const numeric=$(id+"Number");
    if(numeric)numeric.value=$(id).value;
  };
  function installNumeric(range) {
    const label=range.closest("label"),out=label.querySelector("output");
    const num=document.createElement("input");
    num.type="number";num.id=range.id+"Number";num.className="field-input relight-number";
    num.min=range.min;num.max=range.max;num.step=range.step || "1";num.value=range.value;
    num.setAttribute("aria-label",label.textContent.trim()+"数值");out.hidden=true;
    label.insertBefore(num,range);
    num.addEventListener("change",()=>{
      if(!Number.isFinite(num.valueAsNumber)){num.value=range.value;return;}
      range.value=num.value;num.value=range.value;range.dispatchEvent(new Event("input"));
    });
    num.addEventListener("keydown",e=>{if(e.key==="Enter")num.blur();});
    range.addEventListener("input",()=>{num.value=range.value;});
  }
  dialog.querySelectorAll('input[type="range"]').forEach(installNumeric);
  let group;
  for(const [id,[category,name,en]] of Object.entries(fixtures)) {
    if(group?.label!==category){group=document.createElement("optgroup");group.label=category;$("Fixture").add(group);}
    group.append(new Option(name+" ("+en+")",id));
  }
  function setFixture(light,id) {
    const [, , ,color,type,power,soft,cone]=fixtures[id];
    Object.assign(light,{fixture:id,color,type,power,soft,cone,colorMode:id==="moon"?"temperature":"color",kelvin:id==="moon"?10000:5500});
  }
  function afterLightChange(){updateHandles();syncControls();refresh();}
  $("Fixture").onchange=()=>{if(selected){setFixture(selected,$("Fixture").value);afterLightChange();}};
  $("Reset").onclick=()=>{
    if(!selected)return;
    setFixture(selected,"daylight");Object.assign(selected,{texture:"none",enabled:true});
    setCoordinates(selected,surface,45,45,1);afterLightChange();
  };
  $("ColorMode").onchange=()=>{
    selected.colorMode=$("ColorMode").value;
    if(selected.colorMode==="temperature")selected.color=kelvinColor(selected.kelvin || 5500);
    afterLightChange();
  };
  $("Kelvin").oninput=()=>{selected.kelvin=Number($("Kelvin").value);selected.color=kelvinColor(selected.kelvin);afterLightChange();};
  $("Hex").onchange=()=>{
    const hex=$("Hex").value.trim().replace(/^#/,"");
    if(!/^[0-9a-f]{6}$/i.test(hex)){status("颜色需要六位十六进制值，例如 #FFF9EF。");syncControls();return;}
    selected.color="#"+hex.toLowerCase();selected.colorMode="color";afterLightChange();
  };
  for(const [id,name] of Object.entries(textures)){
    const b=document.createElement("button");b.type="button";b.className="mini-btn";b.dataset.texture=id;b.textContent=name;
    b.onclick=()=>{selected.texture=id;afterLightChange();};$("Textures").append(b);
  }
  for(const [name,az,el] of [["左",270,0],["顶",0,90],["右",90,0],["前",0,0],["底",0,-90],["后",180,0]]){
    const b=document.createElement("button");b.type="button";b.className="mini-btn";b.textContent=name;
    b.onclick=()=>{setCoordinates(selected,surface,az,el,coordinates(selected,surface).distance);afterLightChange();};$("Angles").append(b);
  }
  function sceneOption(key,name,param,choices) {
    const row=document.createElement("div");row.className="relight-scene-option";
    const label=document.createElement("label");label.textContent=name;
    const input=document.createElement("input");input.type="checkbox";input.id="relightScene-"+key;
    input.checked=scene[key];label.append(input);row.append(label);
    if(param) {
      const extra=document.createElement("label");extra.textContent=key==="environment"?"环境颜色":"强度 %";
      const control=document.createElement("input");control.type=key==="environment"?"color":"range";control.id="relightScene-"+param;
      control.value=scene[param];extra.append(control);row.append(extra);
      control.oninput=()=>{scene[param]=control.type==="color"?control.value:Number(control.value);refresh();};
    }
    if(choices) {
      const select=document.createElement("select");select.className="field-input";select.id="relightScene-particle";select.setAttribute("aria-label","天气类型");
      for(const [v,t] of Object.entries(choices))select.add(new Option(t,v));row.append(select);
      select.onchange=()=>{scene.particle=select.value;refresh();};
    }
    input.onchange=()=>{
      scene[key]=input.checked;syncScene();
      if(key==="nondestructive" && sourceImage){view=input.checked?"map":"photo";showView();}
      refresh();
    };
    $("SceneControls").append(row);
  }
  for(const args of [["environment","环境光","ambientColor"],["fog","场景雾效","fogAmount"],["cloud","场景云层","cloudAmount"],["weather","场景雨雪沙","weatherAmount",weatherNames],["dispersion","光的色散","dispersionAmount"],["dim","画面压暗"],["cinema","电影模式"],["nondestructive","无损模式"]])sceneOption(...args);
  const renderSelect=document.createElement("select");renderSelect.className="field-input";renderSelect.id="relightScene-render";
  for(const [v,t] of Object.entries(renderNames))renderSelect.add(new Option(t,v));
  const renderLabel=document.createElement("label");renderLabel.textContent="渲染模式";renderLabel.append(renderSelect);$("SceneControls").append(renderLabel);
  renderSelect.onchange=()=>{scene.render=renderSelect.value;refresh();};
  function syncScene(){
    for(const [k,v] of Object.entries(scene)){
      const input=$("Scene-"+k);if(!input)continue;
      if(input.type==="checkbox"){
        input.checked=v;
        Array.from(input.closest(".relight-scene-option").children).slice(1).forEach(el=>{el.hidden=!v;});
      } else input.value=v;
    }
    $("Ambient").closest("label").hidden=!scene.environment;
    uiRange("Ambient",ambient);
  }
  syncScene();
  function syncControls() {
    lights.forEach((light,i)=>{
      const button=$("Select").children[i];
      button.setAttribute("aria-pressed",String(light===selected));
      button.style.setProperty("--light-color",light.color);
      button.classList.toggle("is-off",light.enabled===false);
    });
    $("Enabled").disabled = !selected;
    $("Remove").disabled = $("LightFields").disabled = !selected;
    $("Add").disabled = lights.length >= 8;
    $("Reset").disabled=!selected;
    for (const el of $("Handles").children) el.setAttribute("aria-pressed", String(Number(el.dataset.id) === selected?.id));
    if (selected) {
      $("Color").value = selected.color;
      $("Hex").value=selected.color.toUpperCase();
      $("Fixture").value=selected.fixture || "daylight";
      $("ColorMode").value=selected.colorMode || "color";
      $("TempRow").hidden=selected.colorMode!=="temperature";
      uiRange("Kelvin",selected.kelvin || 5500);
      for(const b of $("Textures").children)b.setAttribute("aria-pressed",String(b.dataset.texture===(selected.texture || "none")));
      $("Enabled").checked = selected.enabled !== false;
      $("Type").value = selected.type || "point";
      $("ConeRow").hidden = selected.type !== "spot";
      $("Distance").hidden = $("DistanceNumber").hidden = selected.type === "directional";
      $("DistanceHint").hidden = selected.type !== "directional";
      const pos=coordinates(selected,surface || {sx:1,sy:1});
      const az=(Math.round(pos.azimuth)+360)%360, polar=90-Math.round(pos.elevation);
      const side=["正前","右前","正右","右后","正后","左后","正左","左前"][Math.round(az/45)%8];
      const position=polar<10?"正上方":polar>170?"正下方":side+(polar<80?"上方":polar>100?"下方":"方");
      $("Direction").textContent=`灯 ${selected.id} · ${position}${selected.enabled===false?" · 已关闭":""}`;
      $("FixtureName").textContent=`${fixtures[selected.fixture || "daylight"][1]} · 水平 ${az}° · 垂直 ${polar}°`;
      for (const [id, value] of [["Azimuth",az],["Elevation",polar],["Distance",(pos.distance*7).toFixed(1)],["Soft",selected.soft],["Power",selected.power],["Cone",selected.cone || 55]]) {
        uiRange(id,value);
      }
      const sf=surface || {sx:1,sy:1},x=(selected.x*2-1)*sf.sx*7,y=2-(selected.y*2-1)*sf.sy*7,z=selected.height*.07;
      const direction=(Math.abs(z)<.04?"":z>0?"前":"后")+(Math.abs(x)<.04?"":x>0?"右":"左")+(Math.abs(y-2)<.04?"":y>2?"上":"下");
      $("Readout").textContent="光源 "+selected.id+" · "+fixtures[selected.fixture || "daylight"][1]+" · "+direction+" · "+selected.color.toUpperCase()+" · "+selected.power+"%\nX "+x.toFixed(2)+"   Y "+y.toFixed(2)+"   Z "+z.toFixed(2)+"   距离 "+(7*pos.distance).toFixed(2)+"   水平 "+az+"°   垂直 "+polar+"°";
    } else {
      $("Enabled").checked=false;
      $("Direction").textContent="点击「加灯」开始布光";
      $("FixtureName").textContent="";
      $("Readout").textContent="当前没有灯位。";
    }
    dialog.querySelector('output[for="relightAmbient"]').value = ambient + "%";
  }
  function addLight() {
    if (lights.length >= 8) return;
    const id = nextLight++;
    selected = {id,enabled:true,texture:"none"};
    setFixture(selected,"softbox");
    const startingAngles=[45,315,145,225,90,270,0,180];
    setCoordinates(selected,surface || {sx:1,sy:320/420},startingAngles[(id-1)%startingAngles.length],45,1);
    lights.push(selected);
    drawHandles();
    refresh();
  }

  function setOptions(id, fields, preferred) {
    const el = $(id);
    el.replaceChildren(...fields.map(field => new Option(field.label || field.name || field.key, field.key)));
    if (preferred) el.value = preferred.key;
    $(id + "Label").hidden = fields.length < 2;
  }
  function canApply() {
    return promptInputs.length>0 && (!sourceAsset || imageInputs.length>0);
  }
  function loadTargets() {
    const state = modules.state.state;
    const inputs = state.workspaceMode === "app" ? (state.currentApp?.inputs || []) : [];
    imageInputs = inputs.filter(workspace.isImageInput);
    promptInputs = inputs.filter(input => workspace.isPromptField(input) &&
      !/negative|负向|负面/i.test([input.key,input.label,input.name].join(" ")));
    setOptions("ImageSlot", imageInputs, imageInputs.find(f => f.key === "mainImage"));
    setOptions("PromptSlot", promptInputs, promptInputs.find(workspace.isPrimaryPromptField));
  }

  async function loadAsset(asset, name, kind, token, original) {
    const src = original || workspace.getImageAssetPreviewSrc(asset);
    if (!src) throw new Error("原图缺少可读取的图像数据。");
    const image = new Image();
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(new Error("图片解码失败，请尝试 PNG 或 JPEG。"));
      image.src = src;
    });
    if (token !== requestId) return;
    useSurface(image, asset, name, kind);
  }
  async function changeSource(work) {
    const token = ++requestId;
    $("Apply").disabled = true;
    try {
      status("正在读取原图…");
      const result = await work();
      if (token !== requestId) return;
      if (result) await loadAsset(result[0], result[1], result[2], token, result[3]);
      if (token === requestId) status("");
    } catch (error) {
      if (token === requestId) status("无法读取原图：" + error.message);
    } finally {
      if (token === requestId) $("Apply").disabled = false;
    }
  }
  function useWorkspaceImage(force) {
    const asset = modules.state.state.formValues?.[$("ImageSlot").value];
    if (asset && (force || sourceKind === "default" || sourceKind === "workspace") &&
        (force || loadedFromField !== asset)) {
      void changeSource(() => [asset, "工作台原图", "workspace"]).then(() => {
        if (sourceAsset === asset) loadedFromField = asset;
      });
    } else if (!asset && sourceKind === "workspace") {
      chooseSphere("default");
    }
  }
  function chooseSphere(kind) {
    ++requestId;
    $("Apply").disabled = false;
    loadedFromField = null;
    status("");
    useSurface(null, null, modelNames[modelId]+"白模", kind);
  }
  async function prepareModel() {
    const request = ++modelRequest;
    const en = modules.i18n.getLocale() === "en";
    $("ModelStatus").hidden = false;
    $("ModelRetry").hidden = true;
    $("ModelMessage").textContent = en ? "Loading 3D models…" : "正在加载布光模型…";
    try {
      await loadRelightMeshes();
    } catch (_) {
      if (request !== modelRequest || !dialog.open) return;
      $("ModelMessage").textContent = en ? "Could not load 3D models." : "布光模型加载失败。";
      $("ModelRetry").textContent = en ? "Retry" : "重试";
      $("ModelRetry").hidden = false;
      return;
    }
    if (request !== modelRequest || !dialog.open) return;
    modelReady = true;
    $("ModelStatus").hidden = true;
    if (pendingPresets.length && !stopPresets) stopPresets = drawPresetThumbnails(pendingPresets);
    if (view === "rig") rig.requestDraw();
  }
  $("ModelRetry").onclick = prepareModel;
  function open() {
    loadTargets();
    if (!dialog.open) dialog.showModal();
    if (!surface) {
      chooseSphere("default");
      pendingPresets = createQuickPresets();
      loadPreset();
    } else showView();
    void prepareModel();
    status("");
    $("Capture").hidden = !modules.runtime.isPluginRuntime();
    $("Place").hidden = Boolean(window.pixelRunnerDesktop) || $("Capture").hidden;
    useWorkspaceImage(false);
    sizeStage();
    scheduleDraw();
  }
  $("Close").onclick = () => dialog.close();
  $("ImageSlot").onchange = () => {
    if (sourceKind === "workspace" || sourceKind === "default") useWorkspaceImage(true);
  };
  $("Sphere").onclick = () => chooseSphere("sphere");
  $("Capture").onclick = () => changeSource(async () => {
    const asset = await workspace.captureCurrentDocumentImage();
    return [asset, asset.capturedFromSelection ? "PS 当前选区" : "PS 当前画布", "capture"];
  });
  const local = async file => {
    const original = file.dataUrl || await new Promise((resolve,reject)=>{
      const reader=new FileReader();reader.onload=()=>resolve(reader.result);
      reader.onerror=()=>reject(new Error("本地图片读取失败"));reader.readAsDataURL(file);
    });
    return [await workspace.buildLocalImageAsset({name:file.name,dataUrl:original}), file.name || "本地原图", "local", original];
  };
  $("Local").onclick = () => {
    if (!modules.runtime.isPluginRuntime()) {
      $("File").value = "";
      $("File").click();
      return;
    }
    void changeSource(async () => {
      const result = await modules.runtime.openImageFile();
      return result?.outcome === "loaded" ? local(result) : null;
    });
  };
  $("File").onchange = () => {
    const file = $("File").files[0];
    if (file) void changeSource(() => local(file));
  };

  $("Add").onclick = addLight;
  $("Remove").onclick = () => {
    lights.splice(lights.indexOf(selected), 1);
    selected = lights.at(-1);
    drawHandles();
    refresh();
  };
  for (const id of ["Azimuth","Elevation","Distance"]) {
    $(id).oninput=()=>{
      if(!selected)return;
      setCoordinates(selected,surface,Number($("Azimuth").value),90-Number($("Elevation").value),Number($("Distance").value)/7);
      updateHandles();syncControls();refresh();
    };
  }
  for (const [id, key] of [["Color","color"], ["Enabled","enabled"], ["Type","type"], ["Cone","cone"], ["Soft","soft"], ["Power","power"], ["Ambient","ambient"]]) {
    $(id).oninput = () => {
      if (key === "ambient") ambient = Number($(id).value);
      else if (selected) selected[key] = id==="Enabled" ? $(id).checked : (id==="Color" || id==="Type") ? $(id).value : Number($(id).value);
      if(id==="Color" && selected)selected.colorMode="color";
      for (const el of $("Handles").children) {
        if (Number(el.dataset.id) === selected?.id) positionHandle(el, selected);
      }
      syncControls();
      refresh();
    };
  }
  const handles = $("Handles");
  handles.onpointerdown = event => {
    const el = event.target.closest("button");
    if (!el || event.button !== 0 || dragging) return;
    selected = lights.find(l => l.id === Number(el.dataset.id));
    syncControls();
    el.focus({preventScroll: true});
    const rect = $("Stage").getBoundingClientRect();
    dragging = {pointerId: event.pointerId, startX: event.clientX, startY: event.clientY,
      x: selected.x, y: selected.y, w: rect.width, h: rect.height, light: selected, el};
    el.setPointerCapture(event.pointerId);
  };
  handles.onpointermove = event => {
    if (!dragging || dragging.pointerId !== event.pointerId) return;
    const {light, x, y, startX, startY, w, h, el} = dragging;
    light.x = clamp(x + (event.clientX - startX) / w);
    light.y = clamp(y + (event.clientY - startY) / h);
    positionHandle(el, light);
    syncControls();
    refresh();
  };
  handles.addEventListener("lostpointercapture", () => { dragging = null; });
  dialog.addEventListener("close", () => {
    if(dialog.open)return;
    ++modelRequest;
    ++requestId;
    $("Apply").disabled = false;
    dragging = null;
    cancelAnimationFrame(drawRequest);
    drawRequest = 0;
    photo.dispose();
    rig.dispose();
    stopPresets?.();stopPresets=null;
  });
  handles.onkeydown = event => {
    const deltas = {ArrowLeft:[-1,0], ArrowRight:[1,0], ArrowUp:[0,-1], ArrowDown:[0,1]};
    const delta = deltas[event.key];
    if (!delta || !event.target.dataset.id) return;
    event.preventDefault();
    selected = lights.find(l => l.id === Number(event.target.dataset.id));
    const step = event.shiftKey ? 0.1 : 0.02;
    selected.x = clamp(selected.x + delta[0] * step);
    selected.y = clamp(selected.y + delta[1] * step);
    positionHandle(event.target, selected);
    syncControls();
    refresh();
  };

  const presets = {
    soft:{ambient:18, fixture:"softbox", lamps:[[41,30,108,"#ffebd6",1.27]]},
    portrait:{ambient:28, lamps:[[-38,32,100,"#ffdfbf"],[50,10,43,"#d6e7ff"],[152,24,80,"#fff3e7"]]},
    split:{ambient:18, lamps:[[-63,12,120,"#ff934d"],[69,20,94,"#819cff"]]},
    rim:{ambient:20, lamps:[[-132,22,145,"#ffd5a7"],[143,15,118,"#a2dbff"],[0,9,27,"#ffffff"]]}
  };
  for(const [id,name,fixture,az,el,ambientLevel,texture] of [
    ["sun","午后日照","daylight",52,44,32],["overcast","阴天漫射","softDay",15,66,62],
    ["moon","月夜侧逆光","moon",135,35,15],["standard","标准罩侧光","reflector",-45,25,28],
    ["deep","深抛塑形","deep",40,32,18],["snoot","束光肖像","snoot",-22,20,20],
    ["box","柔光箱侧前光","softbox",-42,36,36],["stage","舞台追光","fresnel",18,50,14],
    ["beauty","美妆蝶形光","beauty",0,46,38],["tungsten","钨丝暖光","tungsten",-38,20,26],
    ["tube","冷白顶光","fluorescent",6,72,35],["candle","烛边人像","candle",-38,-10,12],
    ["slats","百叶窗日光","daylight",-55,34,22,"blinds"],["neon","霓虹边缘光","neon",105,12,19]
  ]){
    presets[id]={ambient:ambientLevel,fixture,texture,lamps:[[az,el,fixtures[fixture][5],fixtures[fixture][3]]]};
    $("Preset").add(new Option(name,id));
  }
  const storageKey="pixelrunner.relight.rigs.v1";
  let savedRigs=[];
  function listSaved() {
    $("Preset").querySelectorAll("[data-saved]").forEach(el=>el.remove());
    savedRigs.forEach((entry,index)=>{
      const option=new Option(entry.name || "我的灯组 "+(index+1),"saved-"+index);
      option.dataset.saved="1";$("Preset").add(option);
    });
  }
  function selectedPreset() {
    return $("Preset").value.startsWith("saved-") ? Number($("Preset").value.slice(6)) : -1;
  }
  function presetControls() {
    const index=selectedPreset();$("Rename").disabled=$("DeletePreset").disabled=index<0;
    $("PresetName").value=index<0?"":savedRigs[index]?.name || "我的灯组 "+(index+1);
  }
  $("Preset").onchange=presetControls;
  async function storeRigs(next,index){
    await modules.runtime.storageSetItem(storageKey,JSON.stringify(next),{requireHost:modules.runtime.isPluginRuntime()});
    savedRigs=next;listSaved();$("Preset").value=index<0?"portrait":"saved-"+index;presetControls();
  }
  $("Rename").onclick=async()=>{
    const index=selectedPreset(),name=$("PresetName").value.trim();
    if(index<0||!name){status("请输入要保存的配置名称。");return;}
    try{await storeRigs(savedRigs.map((e,i)=>i===index?{...e,name}:e),index);status("配置名称已更新。");}catch(e){status(e.message);}
  };
  $("DeletePreset").onclick=async()=>{
    const index=selectedPreset();if(index<0)return;
    try{await storeRigs(savedRigs.filter((_,i)=>i!==index),-1);status("已删除所选配置。");}catch(e){status(e.message);}
  };
  const savedReady=modules.runtime.storageGetItem(storageKey).then(raw=>{
    const parsed=JSON.parse(raw || "[]");
    if(Array.isArray(parsed)) savedRigs=parsed.filter(p=>Array.isArray(p?.lights) && p.lights.length<=8);
    listSaved();
  }).catch(()=>{});
  $("SavePreset").onclick=async()=>{
    $("SavePreset").disabled=true;
    try {
      await savedReady;
      const name=$("PresetName").value.trim() || "我的灯组 "+(savedRigs.length+1);
      const next=[...savedRigs,{name,ambient,modelId,scene:{...scene},lights:lights.map(l=>({...l,...coordinates(l,surface)}))}];
      await storeRigs(next,next.length-1);status("已保存当前灯组和场景设置。");
    } catch(error){status("保存灯组失败："+error.message);}
    finally{$("SavePreset").disabled=false;}
  };
  function presetLights(preset,target) {
    const lamps=preset.lamps?.map(([azimuth,elevation,power,color,distance=1])=>({azimuth,elevation,power,color,distance})) || preset.lights;
    return lamps.map((lamp,index)=>{
      const light={enabled:true,texture:preset.texture || "none"};
      setFixture(light,preset.fixture || lamp.fixture || "daylight");
      Object.assign(light,lamp,{id:index+1});
      setCoordinates(light,target,lamp.azimuth,lamp.elevation,lamp.distance);
      return light;
    });
  }
  function createQuickPresets() {
    return ["soft","split","rim","portrait"].map(id=>{
      const button=document.createElement("button"), thumbnail=document.createElement("canvas");
      button.type="button";
      button.dataset.preset=id;
      thumbnail.setAttribute("aria-hidden","true");
      button.append(thumbnail,$("Preset").querySelector(`[value="${id}"]`).textContent);
      button.onclick=()=>{$("Preset").value=id;loadPreset();};
      $("QuickPresets").append(button);
      return {canvas:thumbnail,lights:presetLights(presets[id],{sx:1,sy:1}),ambient:presets[id].ambient};
    });
  }
  function loadPreset() {
    const value=$("Preset").value, preset=presets[value] || savedRigs[selectedPreset()];
    if(!preset || !surface)return;
    if(preset.modelId){modelEdited=true;selectModel(preset.modelId);}
    lights.splice(0,lights.length,...presetLights(preset,surface));
    nextLight=lights.length+1;
    selected=lights[0];ambient=preset.ambient;scene={...sceneDefaults,...preset.scene};syncScene();presetControls();
    for(const button of $("QuickPresets").children)button.setAttribute("aria-pressed",String(button.dataset.preset===value));
    drawHandles();refresh({keepPreset:true});
  }
  $("LoadPreset").onclick=loadPreset;

  async function outputMap(place) {
    if(!sourceImage || !sourceAsset || writing)return;
    writing=true;
    const input=sourceAsset, original=sourceImage;
    const snapshot=lights.map(light=>({...light})), fill=ambient,sceneSnapshot={...scene};
    let folder, transfer, output;
    $("Place").disabled=$("Export").disabled=true;
    try {
      const sourceDoc=workspace.resolveSourceDocumentFromImageInputs({inputs:[{key:"source",type:"image"}]},{source:input},input.document);
      if(place && !sourceDoc?.documentId) throw Error("请先读取目标 PS 画布或选区。");
      if(!place) {
        folder=await modules.runtime.chooseImageTileExportFolder(["3D打光-光影层-01.png"]);
        if(!folder?.folderToken)return;
      }
      status("正在生成中性灰光影层…");
      await new Promise(resolve=>setTimeout(resolve,0));
      const detail=prepareSurface(original,1440);
      const layer=document.createElement("canvas");
      layer.width=detail.w;layer.height=detail.h;
      const context=layer.getContext("2d"), pixels=context.createImageData(detail.w,detail.h);
      renderLights(detail,snapshot,fill,pixels,sceneSnapshot);toLightMap(pixels,detail.base);
      context.putImageData(pixels,0,0);
      const placement=workspace.buildAutoPlacementPayload({sourceDocument:sourceDoc});
      if(place) {
        const blob=await new Promise(resolve=>layer.toBlob(resolve,"image/png"));
        if(!blob) throw Error("光影 PNG 编码失败。");
        transfer=await stageBlobForPlacement(modules.runtime.callHost,blob,"image/png");
        const placed=await modules.runtime.callHost("photoshop.placeResultFromUrl",[{...placement,...transfer,
          targetDocumentId:sourceDoc.documentId,mimeType:"image/png",blendMode:"linearLight",opacity:100,
          layerName:"3D 打光 · 光影",allowDuplicatePlacement:true}],{timeoutMs:180000});
        if(!placed?.placed)throw Error("Photoshop 未确认写入新图层。");
        status("已在原文档新增「3D 打光 · 光影」线性光图层，可调节不透明度。");
      } else {
        output=document.createElement("canvas");
        const bounds=placement.targetBounds;
        output.width=Math.max(1,Math.round(bounds ? bounds.right-bounds.left : input.originalWidth || original.naturalWidth));
        output.height=Math.max(1,Math.round(bounds ? bounds.bottom-bounds.top : input.originalHeight || original.naturalHeight));
        const outCtx=output.getContext("2d");
        outCtx.imageSmoothingQuality="high";outCtx.drawImage(layer,0,0,output.width,output.height);
        const encoded=output.toDataURL("image/png").split(",")[1];
        if(!encoded)throw Error("无法编码该尺寸的光影图。");
        await modules.runtime.writeImageTile(folder.folderToken,folder.filenames[0],encoded);
        status("已导出 "+output.width+" × "+output.height+" 的 "+folder.filenames[0]+"。在原图上方用「线性光」混合。");
      }
    } catch(error){status("光影层输出失败："+error.message);}
    finally{
      if(folder?.folderToken)await modules.runtime.releaseImageTileExportFolder(folder.folderToken);
      if(transfer?.transferId)await modules.runtime.callHost("bridge.releaseTransfer",[{transferId:transfer.transferId}]).catch(()=>{});
      if(output)output.width=output.height=1;
      writing=false;$("Export").disabled=!sourceAsset;
      $("Place").disabled=!(sourceAsset?.documentId || sourceAsset?.document?.documentId);
    }
  }
  $("Export").onclick=()=>outputMap(false);
  $("Place").onclick=()=>outputMap(true);
  const messages=[];
  let lastReply="",chatBusy=false;
  function appendMessage(who,text){
    messages.push({who,text});const line=document.createElement("p");
    line.textContent=who+"　"+text;$("Transcript").append(line);$("Transcript").scrollTop=$("Transcript").scrollHeight;
  }
  $("Chat").onclick=()=>{
    const text=$("Prompt").value.trim();
    if(!text){status("请先生成布光提示词。");return;}
    $("Conversation").hidden=false;appendMessage("布光方案",text);
    const cfg=modules.state.getThirdPartyProviderDescriptor()?.config;
    if(!$("ChatModel").value && cfg?.chatModel)$("ChatModel").value=cfg.chatModel;
    $("Question").focus();status("布光参数已导入会话。发送问题后会使用当前渠道的文本模型。");
  };
  $("Send").onclick=async()=>{
    if(chatBusy)return;
    const question=$("Question").value.trim();if(!question){status("请输入布光问题或修改要求。");return;}
    const provider=modules.state.getThirdPartyProviderDescriptor(),cfg=provider?.config;
    if(!cfg?.apiKey){status("请先在第三方设置中配置当前文本渠道的密钥。");return;}
    const model=$("ChatModel").value.trim() || cfg.chatModel;
    if(!model){status("请输入当前渠道支持的对话模型名称。");return;}
    chatBusy=true;$("Send").disabled=$("Chat").disabled=true;
    try{
      const context=messages.map(m=>m.who+"："+m.text).join("\n");
      const result=await modules.runtime.callHost("thirdParty."+provider.id+".optimizePrompt",[{config:{
        apiUrl:cfg.apiUrl,region:cfg.region,channelId:provider.channelId,apiKey:cfg.apiKey,apiFormat:cfg.apiFormat,chatModel:model
      },purpose:"lightingChat",prompt:context+"\n用户："+question,timeout:120}],{timeoutMs:135000});
      if(!result?.text?.trim())throw Error("文本模型没有返回有效内容。");
      appendMessage("你",question);lastReply=result.text.trim();appendMessage("AI",lastReply);
      $("Question").value="";$("UseReply").disabled=false;status("已收到布光回复。");
    }catch(error){status("布光会话失败："+error.message);}
    finally{chatBusy=false;$("Send").disabled=$("Chat").disabled=false;}
  };
  $("UseReply").onclick=()=>{if(lastReply){$("Prompt").value=lastReply;manual=true;status("已将 AI 回复填入可编辑提示词。");}};
  $("Prompt").oninput = () => { manual = true; };
  $("Compile").onclick = () => { compile(); status("已按当前灯位重新生成。"); };
  $("Copy").onclick = async () => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error();
      await navigator.clipboard.writeText($("Prompt").value);
      status("提示词已复制。");
    } catch {
      $("Transfer").open=true;
      $("Prompt").focus();
      $("Prompt").select();
      status(document.execCommand("copy") ? "提示词已复制。" : "已选中提示词，按 Ctrl+C 复制。");
    }
  };
  $("Apply").onclick = () => {
    if (!canApply()) return $("Copy").onclick();
    const state = modules.state.state;
    const app = state.currentApp;
    const key = $("PromptSlot").value, imageKey = $("ImageSlot").value;
    const currentInputs = state.workspaceMode === "app" ? (app?.inputs || []) : [];
    if (!key || !currentInputs.some(field => field.key === key && workspace.isPromptField(field))) {
      status("请先在工作台切换到带正向提示词的应用，再打开布光台。灯位会保留。");
      return;
    }
    if (sourceAsset && !currentInputs.some(field => field.key === imageKey && workspace.isImageInput(field))) {
      status("当前应用没有可用的图片输入。请选择图生图应用，或复制提示词。");
      return;
    }
    const prompt = $("Prompt").value.trim();
    if (!prompt) { status("请先生成或填写重打光提示词。"); return; }
    workspace.collectFormValuesFromDom();
    const historyKey = JSON.stringify([app.appId || app.id, key]);
    const old = String(state.formValues[key] || "").trimEnd();
    const previous = lastApplied.get(historyKey);
    const prefix = previous && old.endsWith(previous) ? old.slice(0, -previous.length).trimEnd() : old;
    state.formValues[key] = [prefix, prompt].filter(Boolean).join("\n\n");
    // Workspace refresh can collect the live form before it rebuilds the controls.
    const field = Array.from(document.querySelectorAll("#dynamicInputContainer textarea[data-form-key]"))
      .find(el => el.dataset.formKey === key);
    if (field) field.value = state.formValues[key];
    lastApplied.set(historyKey, prompt);
    if (sourceAsset) state.formValues[imageKey] = workspace.cloneCaptureAsset(sourceAsset);
    workspace.renderWorkspace();
    dialog.close();
    modules.ui.setActiveView("tabWorkspace");
    modules.ui.logToWorkspace(sourceAsset ? "已填入重打光原图和提示词，可点击「开始运行」。" : "已填入布光提示词。可在工作台选择原图后开始运行。", "info");
  };
  return open;
}
