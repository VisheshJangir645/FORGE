// Native fetch used
async function testCancel() {
    console.log("Starting test-cancel...");
    
    // Simulate VS Code Extension hitting Express
    const ac = new AbortController();
    
    try {
        const res = await fetch('http://127.0.0.1:4571/generate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                instruction: 'Write a very long essay about the history of Rome.',
                fileContext: '',
                language: 'plaintext'
            }),
            signal: ac.signal
        });
        
        console.log("Connected to Express. Reading stream...");
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        
        let chunks = 0;
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            
            const chunkStr = decoder.decode(value);
            console.log(`[Client] Received chunk: ${chunkStr.trim()}`);
            chunks++;
            
            if (chunks === 2) {
                console.log("[Client] Aborting fetch mid-stream!");
                ac.abort();
                break;
            }
        }
    } catch (e) {
        console.log("[Client] Fetch caught error (expected if aborted):", e.name, e.message);
    }
}

testCancel();
