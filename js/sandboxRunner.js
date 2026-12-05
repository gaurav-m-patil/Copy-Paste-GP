/**
 * Isolated Sandbox Runner (executes inside <iframe sandbox="allow-scripts">)
 * No access to parent DOM, localStorage, indexedDB, or crypto keys.
 */
window.addEventListener('message', (e) => {
  if (!e.data || e.data.type !== 'run-code') return;

  const logs = [];
  const fmt = (a) => {
    if (typeof a === 'object' && a !== null) {
      try {
        return JSON.stringify(a, null, 2);
      } catch {
        return String(a);
      }
    }
    return String(a);
  };

  const origLog = console.log;
  const origErr = console.error;
  const origWarn = console.warn;

  console.log = (...args) => logs.push(args.map(fmt).join(' '));
  console.error = (...args) => logs.push('ERR: ' + args.map(fmt).join(' '));
  console.warn = (...args) => logs.push('WARN: ' + args.map(fmt).join(' '));

  try {
    // eslint-disable-next-line no-new-func
    const fn = new Function(e.data.code);
    const res = fn();
    if (res !== undefined) logs.push('=> ' + fmt(res));
  } catch (err) {
    logs.push('❌ Error: ' + err.message);
  } finally {
    console.log = origLog;
    console.error = origErr;
    console.warn = origWarn;
  }

  parent.postMessage({ type: 'sandbox-result', output: logs.join('\n') }, '*');
});
