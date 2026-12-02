import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  parseStreamLine,
  consumeTextStream,
  stripOuterCodeFence,
  buildBoundedContext,
} = require('../../vscode-extension/out/streamParser.js');

test('parseStreamLine handles Bridge, Ollama, OpenAI SSE, and error shapes', () => {
  assert.deepEqual(parseStreamLine('{"chunk":"abc"}'), { chunk: 'abc' });
  assert.deepEqual(parseStreamLine('{"message":{"content":"hi"}}'), { chunk: 'hi' });
  assert.deepEqual(parseStreamLine('{"response":"ok"}'), { chunk: 'ok' });
  assert.deepEqual(parseStreamLine('data: {"choices":[{"delta":{"content":"yo"}}]}'), { chunk: 'yo' });
  assert.equal(parseStreamLine('data: [DONE]'), null);
  assert.equal(parseStreamLine('   '), null);
  assert.deepEqual(parseStreamLine('{"error":"boom"}'), { error: 'boom' });
  assert.deepEqual(parseStreamLine('{"error":{"message":"nested"}}'), { error: 'nested' });
  assert.equal(parseStreamLine('not-json'), null);
});

test('stripOuterCodeFence removes only a single outer markdown fence', () => {
  assert.equal(stripOuterCodeFence('```ts\nconst x = 1;\n```'), 'const x = 1;');
  assert.equal(stripOuterCodeFence('  ```\nhello\nworld\n```  '), 'hello\nworld');
  assert.equal(stripOuterCodeFence('const x = 1;'), 'const x = 1;');
  assert.equal(stripOuterCodeFence('before\n```ts\ncode\n```'), 'before\n```ts\ncode\n```');
});

test('buildBoundedContext handles cursor, selection, and minimum budget clamp', () => {
  const text = '0123456789'.repeat(100);

  const cursorCtx = buildBoundedContext(text, 500, 500, true, 500);
  assert.ok(cursorCtx.includes('<CURSOR/>'));
  assert.ok(cursorCtx.length <= 520);

  const selCtx = buildBoundedContext(text, 400, 420, false, 500);
  assert.ok(selCtx.includes('<SELECTION>'));
  assert.ok(selCtx.includes(text.slice(400, 420)));

  const clampedCtx = buildBoundedContext(text, 0, 10, false, 50);
  assert.ok(clampedCtx.length >= 10);
});

test('consumeTextStream handles AsyncIterable and EOF error payloads', async () => {
  async function* genOk() {
    yield Buffer.from('{"chunk":"a"}\n');
    yield Buffer.from('{"chunk":"b"}');
  }
  let acc = '';
  await consumeTextStream(genOk(), (c) => { acc += c; });
  assert.equal(acc, 'ab');

  async function* genEofErr() {
    yield Buffer.from('{"error":"eof fail"}');
  }
  await assert.rejects(() => consumeTextStream(genEofErr(), () => {}), /eof fail/);
});

test('consumeTextStream handles split NDJSON chunks and midstream errors over HTTP', async () => {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
    if (req.url === '/ok') {
      res.write('{"chunk":"hel');
      setTimeout(() => {
        res.write('lo"}\n{"chunk":" world"}\n');
        res.end();
      }, 15);
    } else {
      res.write('{"chunk":"part"}\n');
      res.write('{"error":"stream failed"}\n');
      res.end();
    }
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  try {
    const okRes = await fetch(`http://127.0.0.1:${port}/ok`);
    let acc = '';
    await consumeTextStream(okRes.body, (c) => { acc += c; });
    assert.equal(acc, 'hello world');

    const errRes = await fetch(`http://127.0.0.1:${port}/err`);
    let errAcc = '';
    await assert.rejects(
      () => consumeTextStream(errRes.body, (c) => { errAcc += c; }),
      /stream failed/
    );
    assert.equal(errAcc, 'part');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
