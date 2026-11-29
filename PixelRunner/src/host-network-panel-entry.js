import "./host/photoshop.js";
import { registerPanelNetwork } from "./host/main.js";
import { installNativeNetwork } from "../../PixelRunner_Desktop/src/host/native-fetch.js";

const { entrypoints } = require("uxp");
let timer, transport;
let destroyed = false;
let helperReported = false;
entrypoints.setup({
  plugin: {
    destroy() {
      destroyed = true;
      clearInterval(timer);
      transport?.dispose();
    }
  }
});

registerPanelNetwork(async (report) => {
  const imported = await require("pixelrunner-network.uxpaddon");
  const addon = imported?.startHttp ? imported : imported?.default;
  if (!addon || !["startHttp", "startHelperHttp", "cancelHttp", "takeHttpMessages"].every(name => typeof addon[name] === "function")) {
    throw new Error("插件联网组件不完整");
  }
  if (destroyed) return;
  transport = installNativeNetwork(addon, {
    onHelperUsed() {
      if (helperReported) return;
      helperReported = true;
      report("Photoshop 内直连失败，云端请求已通过像素起子联网助手接续。");
    }
  });
  timer = setInterval(() => {
    try {
      for (const message of JSON.parse(addon.takeHttpMessages())) transport.receive(message);
    } catch (error) {
      console.error("[PixelRunner] Native HTTP queue failed:", error.message);
    }
  }, 40);
});
