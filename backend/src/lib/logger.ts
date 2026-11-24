type Level = 'info' | 'warn' | 'error' | 'debug';

function log(level: Level, context: string, message: string, meta?: unknown) {
  const ts = new Date().toISOString();
  const line = `[${ts}] [${level.toUpperCase()}] [${context}] ${message}`;
  if (meta !== undefined) {
    if (level === 'error') console.error(line, meta);
    else console.log(line, meta);
  } else {
    if (level === 'error') console.error(line);
    else console.log(line);
  }
}

export function createLogger(context: string) {
  return {
    info: (msg: string, meta?: unknown) => log('info', context, msg, meta),
    warn: (msg: string, meta?: unknown) => log('warn', context, msg, meta),
    error: (msg: string, meta?: unknown) => log('error', context, msg, meta),
    debug: (msg: string, meta?: unknown) => {
      if (process.env.NODE_ENV === 'development') log('debug', context, msg, meta);
    },
  };
}

export const logger = createLogger('app');
