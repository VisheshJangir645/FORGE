const http = require('http');

const port = Number(process.env.PORT || 11434);
const defaultModel = process.env.MOCK_MODEL || 'llama3.1';
const chunkDelayMs = Number(process.env.MOCK_DELAY_MS || 0);

function sendChunks(res, chunks, idx = 0) {
  if (idx >= chunks.length) {
    res.end();
    return;
  }
  res.write(chunks[idx]);
  if (chunkDelayMs > 0) {
    setTimeout(() => sendChunks(res, chunks, idx + 1), chunkDelayMs);
  } else {
    sendChunks(res, chunks, idx + 1);
  }
}

const server = http.createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/api/tags') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ models: [{ name: defaultModel }] }));
    return;
  }

  if (req.method === 'POST' && req.url === '/api/chat') {
    res.writeHead(200, {
      'Content-Type': 'application/x-ndjson',
      'Transfer-Encoding': 'chunked',
    });
    sendChunks(res, [
      JSON.stringify({ message: { content: 'hello' } }) + '\n',
      JSON.stringify({ message: { content: ' world' } }) + '\n',
    ]);
    return;
  }

  if (req.method === 'GET' && req.url === '/models') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ data: [{ id: defaultModel }] }));
    return;
  }

  if (req.method === 'POST' && req.url === '/chat/completions') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Transfer-Encoding': 'chunked',
    });
    sendChunks(res, [
      'data: ' + JSON.stringify({ choices: [{ delta: { content: 'hello' } }] }) + '\n',
      'data: ' + JSON.stringify({ choices: [{ delta: { content: ' world' } }] }) + '\n',
      'data: [DONE]\n',
    ]);
    return;
  }

  if (req.method === 'POST' && req.url === '/generate') {
    res.writeHead(200, {
      'Content-Type': 'application/x-ndjson',
      'Transfer-Encoding': 'chunked',
    });
    sendChunks(res, [
      JSON.stringify({ chunk: 'const ok = true;' }) + '\n',
    ]);
    return;
  }

  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: `Unknown route: ${req.method} ${req.url}` }));
});

server.listen(port, '127.0.0.1', () => {
  const addr = server.address();
  console.log(`Mock server listening on http://127.0.0.1:${addr.port}`);
});
