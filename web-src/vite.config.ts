import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { viteSingleFile } from "vite-plugin-singlefile";

// Output goes to ./single (not dist) and is copied to ../template.html by the build script.
export default defineConfig({
  plugins: [react(), viteSingleFile()],
  build: {
    outDir: "single",
    emptyOutDir: true,
    assetsInlineLimit: 100000000,
    cssCodeSplit: false,
  },
});
