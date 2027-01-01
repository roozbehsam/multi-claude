// A stand-in for the Claude API, so tests use no quota. The last prompt picks the behaviour:
// "tool" asks to run a command, "bad" fails at once, "busy" is overloaded, "drop" cuts the connection, "later" replies after 3 seconds, "slow" never ends, anything else gets a short reply.
const http = require('http');
const text = m => typeof m.content === 'string' ? m.content : m.content.map(b => b.type === 'text' ? b.text : b.type === 'tool_result' ? 'TOOL_RESULT' : '').join('\n');
exports.start = () => new Promise(done => {
  const srv = http.createServer((req, res) => {
    let body = ''; req.on('data', d => body += d).on('end', async () => {
      if (!req.url.startsWith('/v1/messages') || req.url.includes('count_tokens')) { res.writeHead(404); return res.end('{}'); }
      const j = JSON.parse(body), last = text([...j.messages].reverse().find(m => m.role === 'user'));
      const main = (j.tools || []).length > 0, err = (c, type) => { res.writeHead(c, { 'content-type': 'application/json' }); res.end(JSON.stringify({ type: 'error', error: { type, message: type } })); };
      const has = w => main && new RegExp(`(^|\\n)${w}\\s*$`).test(last);
      if (has('bad')) return err(400, 'invalid_request_error');
      if (has('drop')) return req.socket.destroy();
      if (has('later')) await new Promise(r => setTimeout(r, 3000));
      if (has('busy')) return err(529, 'overloaded_error');
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const ev = (type, d) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...d })}\n\n`);
      ev('message_start', { message: { id: 'msg_' + Date.now(), type: 'message', role: 'assistant', model: j.model, content: [], stop_reason: null, usage: { input_tokens: 9000, output_tokens: 1 } } });
      if (has('slow')) return;
      const tool = has('tool');
      ev('content_block_start', { index: 0, content_block: tool ? { type: 'tool_use', id: 'toolu_' + Date.now(), name: 'Bash', input: {} } : { type: 'text', text: '' } });
      ev('content_block_delta', { index: 0, delta: tool ? { type: 'input_json_delta', partial_json: '{"command":"touch made-by-test && sleep 2","description":"Make a file"}' } : { type: 'text_delta', text: 'Reply from the fake API.' } });
      ev('content_block_stop', { index: 0 });
      ev('message_delta', { delta: { stop_reason: tool ? 'tool_use' : 'end_turn' }, usage: { output_tokens: 9 } });
      ev('message_stop', {}); res.end();
    });
  }).listen(0, '127.0.0.1', () => done({ port: srv.address().port, close: () => { srv.closeAllConnections(); srv.close(); } }));
});
// A private config folder and a made-up key: the real login and settings are never read.
exports.env = (dir, project, port) => {
  const fs = require('fs'), key = 'sk-ant-fake-key-for-local-tests-0000';
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(dir + '/.claude.json', JSON.stringify({ hasCompletedOnboarding: true, theme: 'dark', customApiKeyResponses: { approved: [key.slice(-20)], rejected: [] }, projects: { [project]: { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true } } }));
  fs.writeFileSync(dir + '/settings.json', JSON.stringify({ theme: 'dark', tui: 'fullscreen' }));
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE|ANTHROPIC)/.test(k)));
  return { ...env, CLAUDE_CONFIG_DIR: dir, ANTHROPIC_API_KEY: key, ANTHROPIC_BASE_URL: `http://127.0.0.1:${port}`, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_AUTOUPDATER: '1' };
};
