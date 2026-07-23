const { TextDecoder } = require('util');

async function testBuffer() {
    console.log("=== Testing Extension Streaming Logic ===");
    
    // Simulate Ollama NDJSON chunks split precisely mid-JSON
    const simulatedChunks = [
        Buffer.from('{"chunk": "Hello '),
        Buffer.from('World! This '),
        Buffer.from('is a test."}\n{"ch'),
        Buffer.from('unk": " And a second sentence."}\n')
    ];
    
    let fullResponse = '';
    const decoder = new TextDecoder('utf-8');
    let buffer = '';

    // This is the exact logic copied from vscode-extension/src/extension.ts
    for (const chunk of simulatedChunks) {
        console.log(`Received raw bytes: ${chunk.toString('utf-8')}`);
        buffer += decoder.decode(chunk, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        
        for (const line of lines) {
            if (!line.trim()) continue;
            try {
                const data = JSON.parse(line);
                if (data.chunk) {
                    console.log(`-> Successfully parsed chunk: "${data.chunk}"`);
                    fullResponse += data.chunk;
                }
            } catch (e) {
                console.error("-> [FAILED TO PARSE LINE]:", line);
            }
        }
    }
    
    // Flush
    if (buffer.trim()) {
        try {
            const data = JSON.parse(buffer);
            if (data.chunk) fullResponse += data.chunk;
        } catch (e) {
            console.error("-> [FAILED TO PARSE FINAL]:", buffer);
        }
    }

    console.log(`\nFinal Assembled Response: "${fullResponse}"`);
    console.log("Result: " + (fullResponse === "Hello World! This is a test. And a second sentence." ? "PASS" : "FAIL"));
}

testBuffer();
