import { BRIDGE_INTERFACE_VERSION, createBridge } from './index';

// The entry point of dist/engine-bridge.js: one global, nothing else.
(globalThis as Record<string, unknown>).TransitBridge = { createBridge, interfaceVersion: BRIDGE_INTERFACE_VERSION };
