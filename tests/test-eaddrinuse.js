const http = require('http');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

const PORT = 4571;

const server = http.createServer((req, res) => {
    console.log(`[MOCK SERVER] Got request for ${req.url}`);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ instanceId: 'mock-fake-id' }));
});

server.listen(PORT, '127.0.0.1', () => {
    console.log(`[TEST] Port ${PORT} (127.0.0.1) is now occupied.`);
    
    const exePath = path.resolve(__dirname, '../frontend/dist/win-unpacked/Code Assistant.exe');
    console.log(`[TEST] Launching ${exePath}...`);
    
    const electronApp = spawn(exePath, [], {
        env: { ...process.env, ELECTRON_ENABLE_LOGGING: '1' }
    });
    
    electronApp.stdout.on('data', data => console.log(`[STDOUT] ${data.toString().trim()}`));
    electronApp.stderr.on('data', data => console.log(`[STDERR] ${data.toString().trim()}`));
    
    setTimeout(() => {
        console.log(`[TEST] 5 seconds elapsed.`);
        electronApp.kill();
        process.exit(0);
    }, 5000);
});
