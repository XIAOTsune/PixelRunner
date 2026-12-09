import "./host/photoshop.js";
import { registerPanelNetwork } from "./host/main.js";
import { installNativeNetwork } from "../../PixelRunner_Desktop/src/host/native-fetch.js";

const { entrypoints } = require("uxp");
let timer, transport;
let destroyed = false;
entrypoints.setup({
  plugin: {
    destroy() {
      destroyed = true;
      clearInterval(timer);
      transport?.dispose();
    }
  }
});

registerPanelNetwork(async () => {
  const imported = await require("pixelrunner-network.uxpaddon");
  const addon = imported?.startHttp ? imported : imported?.default;
  if (!addon || !["startHttp", "startHelperHttp", "cancelHttp", "takeHttpMessages"].every(name => typeof addon[name] === "function")) {
    throw new Error("插件联网组件不完整");
  }
  if (destroyed) return;
  transport = installNativeNetwork(addon, { preferHelper: true, fallbackToDirect: true });
  timer = setInterval(() => {
    try {
      for (const message of JSON.parse(addon.takeHttpMessages())) transport.receive(message);
    } catch (error) {
      console.error("[PixelRunner] Native HTTP queue failed:", error.message);
    }
  }, 40);
});
