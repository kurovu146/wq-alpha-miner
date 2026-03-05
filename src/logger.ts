const timestamp = () => new Date().toISOString().slice(11, 19);

export const logger = {
  info: (...args: unknown[]) => console.log(`[${timestamp()}]`, ...args),
  warn: (...args: unknown[]) => console.warn(`[${timestamp()}] ⚠`, ...args),
  error: (...args: unknown[]) => console.error(`[${timestamp()}] ✗`, ...args),
  success: (...args: unknown[]) => console.log(`[${timestamp()}] ✓`, ...args),
  debug: (...args: unknown[]) => {
    if (process.env.DEBUG) console.log(`[${timestamp()}] DBG`, ...args);
  },
};
