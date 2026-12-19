import globals from "globals";

export default [
  {
    files: ["src/**/*.js", "scripts/**/*.mjs"],
    rules: {
      "eqeqeq": ["error", "always", { null: "ignore" }],
      "no-eval": "error",
      "no-implied-eval": "error",
      "no-new-func": "error",
      "no-undef": "error",
      "no-unused-vars": ["error", { caughtErrorsIgnorePattern: "^_", argsIgnorePattern: "^_" }],
      "no-dupe-keys": "error",
      "no-unreachable": "error",
      "no-async-promise-executor": "error"
    }
  },
  {
    files: ["src/**/*.js"],
    languageOptions: { globals: globals.browser }
  },
  {
    files: ["src/host*/**/*.js", "src/host*.js"],
    languageOptions: { globals: { require: "readonly", Buffer: "readonly" } }
  },
  {
    files: ["src/webview/**/*.js"],
    languageOptions: { globals: { PIXELRUNNER_DISPLAY_VERSION: "readonly", PIXELRUNNER_BUILD_FLAVOR: "readonly" } }
  },
  {
    files: ["src/license-issuer-private-entry.js"],
    languageOptions: { globals: { __PIXELRUNNER_ISSUER_PRIVATE_PEM_BASE64__: "readonly" } }
  },
  {
    files: ["scripts/test-*.mjs"],
    languageOptions: { globals: globals.browser }
  },
  {
    files: ["scripts/**/*.mjs"],
    languageOptions: { globals: globals.nodeBuiltin }
  }
];
