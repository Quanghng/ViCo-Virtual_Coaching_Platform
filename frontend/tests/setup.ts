import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

afterEach(cleanup);

// jsdom has no layout: every observed element is 640px wide.
globalThis.ResizeObserver = class {
  constructor(private callback: ResizeObserverCallback) {}
  observe() { this.callback([{ contentRect: { width: 640 } } as ResizeObserverEntry], this); }
  unobserve() {}
  disconnect() {}
};