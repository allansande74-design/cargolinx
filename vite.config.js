import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import { fileURLToPath } from "node:url";

// A sub-path deploy (GitHub Pages serves this repo under /cargolinx/) needs every asset and
// manifest reference to carry the base, or the app loads a blank screen. Default stays root.
const BASE = process.env.VITE_BASE || "/";

const DEMO_POLICY = fileURLToPath(new URL("./src/policy-values.demo.mjs", import.meta.url));

export default defineConfig({
  base: BASE,
  // First visit is a 570 KB bundle over a Kenyan mobile connection. Pre-bundled React and
  // a consistently minified, mangled build are the cheap wins; compression belongs at the
  // edge, not here.
  build: {
    target: "es2020",
    minify: "esbuild",
    cssCodeSplit: true,
    sourcemap: false,
    reportCompressedSize: true,
    chunkSizeWarningLimit: 700,
  },
  resolve: {
    alias: [
      // The public demo ships sample policy settings. The operator's figures live in
      // engine/policy-values.mjs and stay out of every bundle we publish.
      { find: /^\.\/policy-values\.mjs$/, replacement: DEMO_POLICY },
    ],
  },
  plugins: [
    react(),
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: ["favicon.svg", "apple-touch-icon.png", "icon-192.png", "icon-512.png"],
      manifest: {
        id: BASE,
        name: "CargoLinx — Altovex Global Logistics",
        short_name: "CargoLinx",
        description:
          "Order lifecycle, quotes, documents and clearance for Altovex Global Logistics. Works offline.",
        lang: "en",
        theme_color: "#071a33",
        background_color: "#071a33",
        display: "standalone",
        orientation: "portrait-primary",
        start_url: BASE,
        scope: BASE,
        categories: ["business", "productivity"],
        icons: [
          { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
          { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
          { src: "/icon-1024.png", sizes: "1024x1024", type: "image/png", purpose: "any" },
          { src: "/maskable-192.png", sizes: "192x192", type: "image/png", purpose: "maskable" },
          { src: "/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
        shortcuts: [
          { name: "New quote", short_name: "Quote", url: "/?view=quote" },
          { name: "My orders", short_name: "Orders", url: "/?view=orders" },
          { name: "Ask Amanda", short_name: "Amanda", url: "/?view=amanda" },
        ],
      },
      workbox: {
        // "mjs" matters: pdf.js loads its worker as a .mjs module, and a worker that was never
        // precached turns "read this rate card offline" into a spinner in a warehouse with no signal.
        globPatterns: ["**/*.{js,mjs,css,html,svg,png,jpg,woff2,webmanifest}"],
        navigateFallback: BASE + "index.html",
        // the film page lives beside the app; without this the service worker answers a
        // navigation to /cargolinx/demo/ with the app shell and the video never appears
        navigateFallbackDenylist: [/\/demo\//],
        runtimeCaching: [
          {
            urlPattern: ({ url }) => url.origin.includes("supabase") || url.pathname.includes("/v1/"),
            handler: "NetworkOnly",
          },
        ],
      },
    }),
  ],
  server: { host: "0.0.0.0", port: 5173 },
});
