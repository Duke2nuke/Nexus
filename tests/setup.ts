process.env.NEXT_PUBLIC_CONVEX_URL = process.env.NEXT_PUBLIC_CONVEX_URL || "https://mock.convex.cloud";
process.env.FIRECRAWL_API_KEY = process.env.FIRECRAWL_API_KEY || "fc-mock-key";
process.env.OPENAI_API_KEY = process.env.OPENAI_API_KEY || "mock-openai-key";
process.env.NEXUS_CONVEX_INTERNAL_KEY = process.env.NEXUS_CONVEX_INTERNAL_KEY || "mock-internal-key";

if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}
