import path from "node:path";

// Embed each worker in its owning bundle. This also works on file: WebViews
// without fetching scripts, adding permissions or shipping loose worker files.
export function renderWorkers(hardenCore = false) {
  return {
    name: "render-workers",
    setup(builder) {
      builder.onLoad({ filter: /\.worker\.js$/ }, async args => {
        const result = await builder.esbuild.build({
          entryPoints: [args.path], bundle: true, write: false, metafile: true,
          target: builder.initialOptions.target, format: "iife", minify: true, legalComments: "none"
        });
        let contents = result.outputFiles[0].text;
        if (hardenCore) {
          const { obfuscateCoreSource } = await import("./release-obfuscation.mjs");
          contents = obfuscateCoreSource(contents, "webview-core");
        }
        return { contents, loader: "text", watchFiles: Object.keys(result.metafile.inputs).map(file => path.resolve(file)) };
      });
    }
  };
}
