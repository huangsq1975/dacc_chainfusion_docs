// e2e only, preloaded with `node -r`: a mailgun-js stand-in. Nothing is sent; each message is
// appended to $E2E_WORK_DIR/logs/mail.jsonl (the flow reads verification links from it).
const Module = require('module');
const fs = require('fs');
const path = require('path');
const out = path.join(process.env.E2E_WORK_DIR, 'logs', 'mail.jsonl');
const original = Module.prototype.require;
Module.prototype.require = function (id) {
  if (id === 'mailgun-js') {
    return () => ({
      messages: () => ({
        send: async (m) => {
          fs.appendFileSync(out, JSON.stringify({ at: new Date().toISOString(), ...m }) + '\n');
          return { id: 'e2e-' + Date.now(), message: 'captured, not sent' };
        },
      }),
    });
  }
  return original.apply(this, arguments);
};
