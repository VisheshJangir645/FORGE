

// We have to mock fetch and TextDecoder because we run this in node.
// Note: streamFromOllama is imported from ts via compiling or we just use fetch directly to simulate.
// Actually, it's easier to just hit the local dev server and ollama directly with fetch in Node 18.

async function testDirectOllama() {
    console.log("\n=== TEST 1: Direct to Ollama (Simulating Web UI) ===");
    const payload = {
        model: 'llama3.1', // use a known model
        messages: [{ role: 'user', content: 'Say hello in one word.' }],
        stream: true,
        options: { temperature: 0.7 }
    };
    
    try {
        const res = await fetch('http://127.0.0.1:11434/api/chat', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        
        console.log("Ollama Response Status:", res.status);
        if (!res.ok) {
            console.log("Error body:", await res.text());
            return;
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            const str = decoder.decode(value, { stream: true });
            console.log("[RAW CHUNK from Ollama]:", str);
            buffer += str;
        }
        console.log("[FINAL PARSED ASSEMBLED]:", buffer.substring(0, 100));
    } catch (e) {
        console.log("Error reaching Ollama directly:", e.message);
    }
}

async function testExpressGenerate() {
    console.log("\n=== TEST 2: Express /generate (Simulating VS Code Extension) ===");
    const payload = {
        instruction: 'Say hello in one word.',
        fileContext: ''
    };
    
    try {
        const res = await fetch('http://127.0.0.1:4571/generate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        
        console.log("Express Response Status:", res.status);
        
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            const str = decoder.decode(value, { stream: true });
            console.log("[RAW CHUNK from Express]:", str);
            buffer += str;
        }
        console.log("[FINAL PARSED ASSEMBLED]:", buffer.substring(0, 100));
    } catch (e) {
        console.log("Error reaching Express:", e.message);
    }
}

async function run() {
    await testDirectOllama();
    await testExpressGenerate();
}

run();
