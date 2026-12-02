// The mock must patch `fetch` before any client module loads, so the app itself is imported after it.
// `import.meta.env.MODE` is replaced at build time, so a production build drops the mock entirely.
if (import.meta.env.MODE === "mock") await import("./mock/install.ts")
await import("./boot.ts")
