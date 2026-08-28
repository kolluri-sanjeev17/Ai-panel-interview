import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      // Forwards /api/claude -> local proxy server (see server.js)
      // so the app never needs to call api.anthropic.com directly from the browser.
      "/api": "http://localhost:8787",
    },
  },
});
