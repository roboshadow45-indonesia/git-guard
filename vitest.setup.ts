import { vi } from "vitest";

// Mock fetch globally for Telegram / API calls
globalThis.fetch = vi.fn();
