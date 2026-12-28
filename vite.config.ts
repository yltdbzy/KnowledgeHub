import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import svgr from "vite-plugin-svgr";
import { makeTagger } from "miaoda-sc-plugin";
import path from "path";
import { readFileSync } from "node:fs";

const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as { version: string };

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  plugins: [
    makeTagger(),
    react(),
    svgr({
      svgrOptions: {
        icon: true,
        exportType: "named",
        namedExport: "ReactComponent",
      },
    }),
  ],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
  optimizeDeps: {
    include: [
      "react",
      "react-dom",
      "react-dom/client",
      "react/jsx-runtime",
      "react/jsx-dev-runtime",
    ],
  },
  build: {
    chunkSizeWarningLimit: 700,
    rollupOptions: {
      output: {
        // 把体积大且很少变动的依赖拆出去，发版时用户只需重新下载业务代码
        manualChunks(id: string) {
          if (!id.includes("node_modules")) return undefined;
          if (/[\\/]node_modules[\\/](react|react-dom|react-router|react-router-dom|scheduler)[\\/]/.test(id)) return "vendor-react";
          if (id.includes("@radix-ui") || id.includes("cmdk") || id.includes("sonner") || id.includes("motion")) return "vendor-ui";
          if (id.includes("@supabase") || id.includes("eventsource-parser")) return "vendor-supabase";
          if (id.includes("marked") || id.includes("dompurify") || id.includes("highlight.js") || id.includes("katex")) return "vendor-markdown";
          return undefined;
        },
      },
    },
  },
});
