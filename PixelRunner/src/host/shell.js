const TUTORIAL_RELATIVE_PATH = ["pages", "runninghub-guide.html"];
function getUxpModule() {
  if (typeof require !== "function") {
    throw new Error("UXP shell module is unavailable");
  }
  return require("uxp");
}
function isShellSuccess(result) {
  return result === "" || result === true || result == null;
}
function createFileUrlFromPath(nativePath) {
  const rawPath = String(nativePath || "").trim();
  if (!rawPath) return "";

  const normalized = rawPath.replace(/\\/g, "/");
  if (/^[a-zA-Z]:\//.test(normalized)) {
    return encodeURI(`file:///${normalized}`);
  }
  if (normalized.startsWith("//")) {
    return encodeURI(`file:${normalized}`);
  }
  if (normalized.startsWith("/")) {
    return encodeURI(`file://${normalized}`);
  }
  return "";
}
function joinNativePath(basePath, segments = []) {
  const normalizedBase = String(basePath || "").trim().replace(/[\\/]+$/, "");
  if (!normalizedBase) return "";
  const cleanSegments = (Array.isArray(segments) ? segments : [])
    .map((segment) => String(segment || "").trim().replace(/^[\\/]+|[\\/]+$/g, ""))
    .filter(Boolean);
  if (!cleanSegments.length) return normalizedBase;

  const separator = normalizedBase.includes("\\") && !normalizedBase.includes("/") ? "\\" : "/";
  return `${normalizedBase}${separator}${cleanSegments.join(separator)}`;
}
export async function resolveTutorialPath() {
  try {
    const { storage } = getUxpModule();
    const localFileSystem = storage && storage.localFileSystem;
    if (!localFileSystem || typeof localFileSystem.getPluginFolder !== "function") {
      return { ok: false, path: "" };
    }

    const pluginFolder = await localFileSystem.getPluginFolder();
    if (!pluginFolder) return { ok: false, path: "" };

    if (typeof pluginFolder.getEntry === "function") {
      try {
        const pagesFolder = await pluginFolder.getEntry(TUTORIAL_RELATIVE_PATH[0]);
        if (pagesFolder && typeof pagesFolder.getEntry === "function") {
          const tutorialEntry = await pagesFolder.getEntry(TUTORIAL_RELATIVE_PATH[1]);
          if (tutorialEntry && tutorialEntry.nativePath) {
            const path = String(tutorialEntry.nativePath);
            return { ok: true, path, url: "" };
          }
        }
      } catch (_) {
        // Fallback to nativePath join below.
      }
    }

    if (pluginFolder.nativePath) {
      const path = joinNativePath(pluginFolder.nativePath, TUTORIAL_RELATIVE_PATH);
      return { ok: true, path, url: "" };
    }
  } catch (_) {
    return { ok: false, path: "", url: "" };
  }

  return { ok: false, path: "", url: "" };
}

export async function openExternalUrl(args = []) {
  const [url, developerText] = Array.isArray(args) ? args : [];
  const targetUrl = String(url || "").trim();
  if (!/^https?:\/\/[^\s/?#@\\]+(?:[/?#][^\s\\]*)?$/i.test(targetUrl)) throw new Error("Invalid external HTTP(S) URL");

  const { shell } = getUxpModule();
  if (!shell || typeof shell.openExternal !== "function") {
    throw new Error("UXP shell.openExternal is unavailable");
  }

  const result = await shell.openExternal(targetUrl, String(developerText || ""));
  return {
    ok: isShellSuccess(result),
    result: result == null ? "" : String(result),
    url: targetUrl
  };
}
export async function openLocalPath(args = []) {
  const [nativePath, developerText] = Array.isArray(args) ? args : [];
  const targetPath = String(nativePath || "").trim();
  if (!targetPath) throw new Error("Missing path");

  const fileUrl = createFileUrlFromPath(targetPath);

  if (typeof globalThis.__pixelrunnerOpenLocalPath === "function") {
    try {
      const nativeOpened = await globalThis.__pixelrunnerOpenLocalPath(targetPath, String(developerText || ""));
      if (nativeOpened === true) {
        return {
          ok: true,
          result: "",
          path: targetPath,
          url: fileUrl,
          via: "native"
        };
      }
    } catch (_) {
      // Fall through to UXP shell below.
    }
  }

  const { shell } = getUxpModule();
  if (!shell || (typeof shell.openPath !== "function" && typeof shell.openExternal !== "function")) {
    throw new Error("UXP shell.openPath is unavailable");
  }

  let openPathError = null;
  let result = null;
  if (typeof shell.openPath === "function") {
    try {
      result = await shell.openPath(targetPath, String(developerText || ""));
      if (isShellSuccess(result)) {
        return {
          ok: true,
          result: result == null ? "" : String(result),
          path: targetPath,
          url: fileUrl,
          via: "openPath"
        };
      }
    } catch (error) {
      openPathError = error;
    }
  }

  if (fileUrl && typeof shell.openExternal === "function") {
    try {
      const fallbackResult = await shell.openExternal(fileUrl, String(developerText || ""));
      if (isShellSuccess(fallbackResult)) {
        return {
          ok: true,
          result: fallbackResult == null ? "" : String(fallbackResult),
          path: targetPath,
          url: fileUrl,
          via: "openExternal"
        };
      }
      return {
        ok: false,
        result: fallbackResult == null ? "" : String(fallbackResult),
        path: targetPath,
        url: fileUrl,
        via: "openExternal"
      };
    } catch (fallbackError) {
      if (!openPathError) openPathError = fallbackError;
    }
  }

  if (openPathError) throw openPathError;
  return {
    ok: false,
    result: result == null ? "" : String(result),
    path: targetPath,
    url: fileUrl,
    via: "openPath"
  };
}
