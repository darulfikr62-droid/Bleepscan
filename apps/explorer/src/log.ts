/** Structured JSON logging — one line per event, machine-parseable (PRD §5.2). */

type Level = 'debug' | 'info' | 'warn' | 'error';

const LEVELS: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };
const threshold = LEVELS[(process.env.LOG_LEVEL as Level) ?? 'info'] ?? 20;

function emit(level: Level, component: string, msg: string, fields?: Record<string, unknown>): void {
  if (LEVELS[level] < threshold) return;
  const line = JSON.stringify({
    ts: new Date().toISOString(),
    level,
    component,
    msg,
    ...fields,
  });
  if (level === 'error') process.stderr.write(line + '\n');
  else process.stdout.write(line + '\n');
}

export function logger(component: string) {
  return {
    debug: (msg: string, fields?: Record<string, unknown>) => emit('debug', component, msg, fields),
    info: (msg: string, fields?: Record<string, unknown>) => emit('info', component, msg, fields),
    warn: (msg: string, fields?: Record<string, unknown>) => emit('warn', component, msg, fields),
    error: (msg: string, fields?: Record<string, unknown>) => emit('error', component, msg, fields),
  };
}

export type Logger = ReturnType<typeof logger>;
