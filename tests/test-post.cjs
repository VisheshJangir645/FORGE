const http = require('http');

const data = JSON.stringify({ instruction: 'write a hello world in python' });

const req = http.request({
  hostname: 'localhost',
  port: 4571,
  path: '/generate',
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'Content-Length': data.length
  }
}, (res) => {
  let responseBody = '';
  res.on('data', (chunk) => responseBody += chunk);
  res.on('end', () => console.log('Response:', responseBody));
});

req.on('error', (e) => console.error(e));
req.write(data);
req.end();
