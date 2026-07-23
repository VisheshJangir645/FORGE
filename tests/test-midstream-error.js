const http = require('http');

const server = http.createServer((req, res) => {
    res.setHeader('Content-Type', 'application/x-ndjson');
    res.setHeader('Transfer-Encoding', 'chunked');
    
    // Simulate first valid chunk
    res.write(JSON.stringify({ chunk: "Here is some code:" }) + '\n');
    
    // Simulate Ollama crash mid-stream!
    setTimeout(() => {
        res.write(JSON.stringify({ error: "Ollama connection lost" }) + '\n');
        res.end();
    }, 500);
});

server.listen(4571, '127.0.0.1', async () => {
    console.log("[TEST] Mock Desktop Server started. Simulating VS Code extension request...");
    
    // Simulate VS Code extension behavior
    let isGenerating = true; // State tracking
    
    try {
        const res = await fetch('http://127.0.0.1:4571/generate', { method: 'POST' });
        
        // Simulating the Web Streams approach
        const reader = res.body.getReader();
        const decoder = new TextDecoder('utf-8');
        let buffer = '';
        let fullResponse = '';
        
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split('\n');
            buffer = lines.pop() || '';
            
            for (const line of lines) {
                if (!line.trim()) continue;
                const data = JSON.parse(line);
                if (data.error) {
                    console.log(`[TEST] Parsed error chunk! Throwing Error...`);
                    throw new Error(data.error);
                }
                if (data.chunk) fullResponse += data.chunk;
            }
        }
        
    } catch (e) {
        console.log(`[TEST] Caught Error in VS Code Extension: ${e.message}`);
    } finally {
        console.log(`[TEST] Running finally block...`);
        isGenerating = false;
    }
    
    console.log(`[TEST] isGenerating reset to: ${isGenerating}`);
    server.close();
});
