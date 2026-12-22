import js from "@eslint/js";
import prettier from "eslint-config-prettier";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";
import tseslint from "typescript-eslint";

const BANNED_MATH = [
  "sin",
  "cos",
  "tan",
  "asin",
  "acos",
  "atan",
  "atan2",
  "sinh",
  "cosh",
  "tanh",
  "pow",
  "exp",
  "expm1",
  "log",
  "log2",
  "log10",
  "log1p",
  "cbrt",
  "hypot",
];

const TRANSCENDENTAL_MSG =
  "Math transcendentals are not correctly rounded and may differ between JS engines, which would break deterministic simulation. Use Math.sqrt/abs/min/max/floor/ceil/round/trunc/sign or an in-repo implementation.";

/** Selector fragments shared by every physics purity rule. */
const physicsSyntax = [
  {
    selector: "BinaryExpression[operator='**'], AssignmentExpression[operator='**=']",
    message: `The ** operator is banned in physics: it maps to Math.pow, whose results can differ between JS engines. Use multiplication or Math.sqrt.`,
  },
  {
    selector: "NewExpression[callee.name='Date'], CallExpression[callee.name='Date']",
    message: "Date is banned in physics: wall-clock time makes the simulation non-deterministic.",
  },
  {
    selector: `VariableDeclarator[init.name='Math'] > ObjectPattern > Property[key.name=/^(${BANNED_MATH.join("|")}|random)$/]`,
    message: `Destructuring banned Math functions is not allowed in physics. ${TRANSCENDENTAL_MSG}`,
  },
  {
    selector: "MemberExpression[object.name='Math'][computed=true]",
    message:
      "Computed access on Math is banned in physics so banned functions cannot be reached indirectly. Use Math.<name> directly.",
  },
  {
    selector: "ImportDeclaration[source.value=/^[^.]/]",
    message:
      "Physics may only use relative imports (zero runtime dependencies, no UI or app code, no node:* APIs).",
  },
  {
    selector:
      "ExportAllDeclaration[source.value=/^[^.]/], ExportNamedDeclaration[source.value=/^[^.]/]",
    message: "Physics may only re-export from relative paths.",
  },
  {
    selector: "ImportExpression:not([source.value=/^[.]/])",
    message: "Physics may only dynamically import relative paths.",
  },
  {
    selector: "CallExpression[callee.name='require']",
    message: "Physics must not use require(); use relative ES imports only.",
  },
];

const physicsProperties = [
  {
    object: "Math",
    property: "random",
    message: "Math.random is banned in physics: the simulator must be deterministic.",
  },
  {
    object: "Date",
    property: "now",
    message:
      "Date.now is banned in physics: wall-clock time makes the simulation non-deterministic.",
  },
  {
    object: "performance",
    property: "now",
    message: "performance.now is banned in physics: timing makes the simulation non-deterministic.",
  },
  ...BANNED_MATH.map((property) => ({
    object: "Math",
    property,
    message: `Math.${property} is banned in physics. ${TRANSCENDENTAL_MSG}`,
  })),
];

const MEDIABUNNY_MSG =
  "Use apps/web/src/video/media.ts; it is the only module that may import Mediabunny (MPL-2.0).";

const ORT_MSG =
  "Use apps/web/src/photo/detector.ts; it is the only module that may import ONNX Runtime Web, and the only one in the photo import that may fetch (the model, from this site).";

/**
 * Ways to reach the network that the photo import must not use outside detector.ts: requests,
 * sockets, loading scripts, and images (whose address could carry data).
 */
const PHOTO_NETWORK = [
  "fetch",
  "XMLHttpRequest",
  "WebSocket",
  "EventSource",
  "importScripts",
  "Request",
  "Image",
  "WebTransport",
  "RTCPeerConnection",
];
const PHOTO_NETWORK_RE = `/^(${[...PHOTO_NETWORK, "sendBeacon"].join("|")})$/`;

/** Dynamic imports of Mediabunny and ONNX Runtime, banned outside their one module each. */
const PACKAGE_IMPORT_SYNTAX = [
  { selector: "ImportExpression[source.value=/^mediabunny/]", message: MEDIABUNNY_MSG },
  {
    selector: "ImportExpression > TemplateLiteral.source[quasis.0.value.raw=/^mediabunny/]",
    message: MEDIABUNNY_MSG,
  },
  { selector: "ImportExpression[source.value=/^onnxruntime-web/]", message: ORT_MSG },
  {
    selector: "ImportExpression > TemplateLiteral.source[quasis.0.value.raw=/^onnxruntime-web/]",
    message: ORT_MSG,
  },
];

/** What else the photo import may not write, besides the globals in PHOTO_NETWORK. */
const PHOTO_SYNTAX = [
  {
    selector: `MemberExpression[computed=true][property.value=${PHOTO_NETWORK_RE}]`,
    message: ORT_MSG,
  },
  ...[
    "MemberExpression[computed=true][object.name=/^(globalThis|self|window)$/][property.type!='Literal']",
    // The same through a cast, such as `(self as never)[name]`.
    "MemberExpression[computed=true][object.expression.name=/^(globalThis|self|window)$/][property.type!='Literal']",
  ].map((selector) => ({
    selector,
    message: `${ORT_MSG} (A computed name on the global object could be one of them.)`,
  })),
  {
    selector: "AssignmentExpression > MemberExpression.left[property.name=/^(src|href|srcset)$/]",
    message: `${ORT_MSG} (Setting an address loads it.)`,
  },
  {
    // window.open and self.open, however cast: a new page whose address could carry data.
    selector:
      "CallExpression > MemberExpression.callee[property.name='open'] > .object Identifier[name=/^(globalThis|self|window)$/], CallExpression > MemberExpression.callee[property.name='open'] > Identifier.object[name=/^(globalThis|self|window)$/]",
    message: `${ORT_MSG} (Opening a page could carry data in its address.)`,
  },
  {
    // The bare global `open(...)` on the page, and moving the page with location.assign/replace.
    selector:
      "CallExpression[callee.type='Identifier'][callee.name='open'], CallExpression[callee.object.name='location'][callee.property.name=/^(assign|replace)$/]",
    message: `${ORT_MSG} (Opening or moving to a page could carry data in its address.)`,
  },
  {
    selector:
      "CallExpression[callee.property.name='setAttribute'][arguments.0.value=/^(src|href|srcset)$/]",
    message: `${ORT_MSG} (Setting an address loads it.)`,
  },
  {
    selector: "ImportExpression[source.type='Literal'][source.value=/^(?!\\.\\.?\\/)/]",
    message: `${ORT_MSG} (Only relative modules may be imported dynamically.)`,
  },
  {
    selector: "ImportExpression[source.type!='Literal']",
    message: `${ORT_MSG} (Only relative modules may be imported dynamically.)`,
  },
];

/** Browser storage the video screen must not touch (a clip is never stored). */
const VIDEO_STORAGE = ["indexedDB", "caches", "localStorage", "sessionStorage"];

export default tseslint.config(
  { ignores: ["**/dist/**", "**/node_modules/**", "**/coverage/**", "**/.vite/**"] },
  js.configs.recommended,
  tseslint.configs.recommended,
  { languageOptions: { globals: globals.node } },
  {
    // The service worker: pwa/vitePlugin.ts fills in the two lists when it writes it.
    files: ["apps/web/pwa/serviceWorker.js"],
    languageOptions: {
      globals: { ...globals.serviceworker, __SHELL__: "readonly", __LARGE__: "readonly" },
    },
  },
  {
    // Node, with functions that run in the page it opens.
    files: ["apps/web/scripts/make-images.mjs"],
    languageOptions: { globals: { ...globals.node, document: "readonly" } },
  },
  {
    files: ["apps/web/**/*.{ts,tsx}"],
    extends: [reactHooks.configs.flat.recommended],
    languageOptions: { globals: globals.browser },
    rules: {
      // Mediabunny (MPL-2.0) is reached only through src/video/media.ts, so it can be replaced:
      // no static import of it or of a file inside it, and no dynamic import either.
      "no-restricted-imports": [
        "error",
        {
          paths: [
            { name: "mediabunny", message: MEDIABUNNY_MSG },
            { name: "onnxruntime-web", message: ORT_MSG },
          ],
          patterns: [
            { group: ["mediabunny/*"], message: MEDIABUNNY_MSG },
            { group: ["onnxruntime-web/*"], message: ORT_MSG },
          ],
        },
      ],
      "no-restricted-syntax": ["error", ...PACKAGE_IMPORT_SYNTAX],
    },
  },
  {
    files: ["apps/web/src/video/media.ts"],
    rules: { "no-restricted-imports": "off", "no-restricted-syntax": "off" },
  },
  {
    // The photo import reaches the network only to fetch the ball detector's model from this
    // site, in detector.ts: nothing else in it may fetch, so the photo cannot be sent.
    // Tests do not ship, and may stand in for the network.
    files: ["apps/web/src/photo/**/*.{ts,tsx}"],
    ignores: ["apps/web/src/photo/detector.ts", "apps/web/src/photo/**/*.test.{ts,tsx}"],
    rules: {
      "no-restricted-syntax": ["error", ...PACKAGE_IMPORT_SYNTAX, ...PHOTO_SYNTAX],
      "no-restricted-globals": [
        "error",
        ...PHOTO_NETWORK.map((name) => ({ name, message: ORT_MSG })),
      ],
      "no-restricted-properties": [
        "error",
        ...PHOTO_NETWORK.map((property) => ({ property, message: ORT_MSG })),
        { property: "sendBeacon", message: ORT_MSG },
      ],
    },
  },
  {
    files: ["apps/web/src/photo/detector.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [{ name: "mediabunny", message: MEDIABUNNY_MSG }],
          patterns: [{ group: ["mediabunny/*"], message: MEDIABUNNY_MSG }],
        },
      ],
      "no-restricted-syntax": [
        "error",
        {
          selector: "ImportExpression[source.value=/^mediabunny/]",
          message: MEDIABUNNY_MSG,
        },
        {
          selector: "ImportExpression > TemplateLiteral.source[quasis.0.value.raw=/^mediabunny/]",
          message: MEDIABUNNY_MSG,
        },
      ],
    },
  },
  {
    // A clip and everything made from it stay in memory on this device: the video screen never
    // stores anything in the browser (the e2e test checks storage is empty afterwards).
    files: ["apps/web/src/video/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-globals": [
        "error",
        ...VIDEO_STORAGE.map((name) => ({
          name,
          message: `${name} is banned in the video screen: a clip must never be stored.`,
        })),
      ],
      "no-restricted-properties": [
        "error",
        {
          property: "storage",
          message:
            "navigator.storage (and the private file system) is banned in the video screen: a clip must never be stored.",
        },
        ...VIDEO_STORAGE.map((property) => ({
          property,
          message: `${property} is banned in the video screen: a clip must never be stored.`,
        })),
      ],
    },
  },
  {
    files: ["packages/physics/src/**/*.ts"],
    rules: {
      "no-restricted-properties": ["error", ...physicsProperties],
      "no-restricted-syntax": ["error", ...physicsSyntax],
    },
  },
  {
    // The planner follows the physics' determinism rules (the same route on every machine),
    // but may import the physics and tables packages.
    files: ["packages/planner/src/**/*.ts"],
    rules: {
      "no-restricted-properties": [
        "error",
        ...physicsProperties.map((p) => ({
          ...p,
          message: p.message.replace("in physics", "in the planner"),
        })),
      ],
      "no-restricted-syntax": [
        "error",
        ...physicsSyntax
          .filter((s) => !/Import|Export|require/.test(s.selector))
          .map((s) => ({ ...s, message: s.message.replace("in physics", "in the planner") })),
        {
          selector:
            "ImportDeclaration[source.value=/^[^.]/][source.value!='@baize/physics'][source.value!='@baize/tables'], ExportAllDeclaration[source.value=/^[^.]/], ExportNamedDeclaration[source.value=/^[^.]/]",
          message: "The planner may import only relative paths, @baize/physics and @baize/tables.",
        },
        {
          selector: "ImportExpression:not([source.value=/^[.]/])",
          message: "The planner may only dynamically import relative paths.",
        },
        {
          selector: "CallExpression[callee.name='require']",
          message: "The planner must not use require(); use ES imports only.",
        },
      ],
      "no-restricted-globals": [
        "error",
        ...["fetch", "XMLHttpRequest", "WebSocket", "localStorage", "indexedDB", "document"].map(
          (name) => ({
            name,
            message: `${name} is banned in the planner: it works only on the positions it is given.`,
          }),
        ),
      ],
    },
  },
  {
    files: ["packages/tables/src/**/*.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "ImportDeclaration[source.value=/^[^.]/], ExportAllDeclaration[source.value=/^[^.]/], ExportNamedDeclaration[source.value=/^[^.]/]",
          message: "Tables has no dependencies: only relative imports are allowed.",
        },
        {
          selector: "ImportExpression:not([source.value=/^[.]/])",
          message: "Tables may only dynamically import relative paths.",
        },
      ],
    },
  },
  {
    files: ["packages/vision/src/**/*.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "ImportDeclaration[source.value=/^[^.]/][source.value!='@baize/tables'][source.value!='@baize/physics'], ExportAllDeclaration[source.value=/^[^.]/], ExportNamedDeclaration[source.value=/^[^.]/]",
          message:
            "Vision may import only relative paths, @baize/tables and @baize/physics: photos and clips are processed in the browser with nothing else involved.",
        },
        {
          selector: "ImportExpression:not([source.value=/^[.]/])",
          message: "Vision may only dynamically import relative paths.",
        },
        {
          selector: "CallExpression[callee.name='require']",
          message: "Vision must not use require(); use relative ES imports only.",
        },
      ],
      "no-restricted-globals": [
        "error",
        ...[
          "fetch",
          "XMLHttpRequest",
          "WebSocket",
          "EventSource",
          "navigator",
          "localStorage",
          "sessionStorage",
          "indexedDB",
          "caches",
          "document",
          "window",
          "importScripts",
        ].map((name) => ({
          name,
          message: `${name} is banned in vision: a photo must never be uploaded or stored, and the package must not reach outside the pixels it is given.`,
        })),
      ],
      "no-restricted-properties": [
        "error",
        ...["fetch", "localStorage", "sessionStorage", "indexedDB", "caches", "navigator"].flatMap(
          (property) =>
            ["globalThis", "self"].map((object) => ({
              object,
              property,
              message: `${object}.${property} is banned in vision: a photo must never be uploaded or stored.`,
            })),
        ),
      ],
    },
  },
  prettier,
);
