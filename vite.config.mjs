import { fileURLToPath } from "node:url";

export default {
  build: {
    rollupOptions: {
      input: {
        desk: fileURLToPath(new URL("./index.html", import.meta.url)),
        portfolio: fileURLToPath(new URL("./portfolio.html", import.meta.url)),
        testnet: fileURLToPath(new URL("./testnet.html", import.meta.url))
      }
    }
  }
};
