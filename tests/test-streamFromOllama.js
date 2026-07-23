async function streamFromOllama(history, config, callbacks, signal) {
  try {
    const payload = {
      model: config.model,
      messages: history,
      stream: true,
      options: {
        temperature: config.temperature ?? 0.7
      }
    };
    console.log("[OllamaStream] Sending payload to Ollama:", JSON.stringify(payload, null, 2));

    const cleanUrl = config.baseUrl.endsWith('/') ? config.baseUrl.slice(0, -1) : config.baseUrl;
    const response = await fetch(`${cleanUrl}/api/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal
    });

    if (!response.ok) {
      throw new Error("HTTP Error " + response.status);
    }

    if (!response.body) {
      throw new Error("No response body available from Ollama.");
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let isFirstToken = true;
    let buffer = '';

    while (true) {
      const { value, done } = await reader.read();
      
      if (done) {
        if (buffer.trim()) {
            try {
                const data = JSON.parse(buffer);
                if (data.message && data.message.content) {
                    callbacks.onChunk(data.message.content);
                } else if (data.response) {
                    callbacks.onChunk(data.response);
                }
            } catch (e) {
                console.warn("Failed to parse final NDJSON line:", buffer);
            }
        }
        callbacks.onComplete();
        break;
      }

      if (isFirstToken && callbacks.onFirstToken) {
        callbacks.onFirstToken();
        isFirstToken = false;
      }

      const decodedString = decoder.decode(value, { stream: true });
      buffer += decodedString;
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const line of lines) {
        if (!line.trim()) continue;
        
        try {
          const data = JSON.parse(line);
          if (data.message && typeof data.message.content === 'string') {
            callbacks.onChunk(data.message.content);
          } else if (data.response) {
            callbacks.onChunk(data.response);
          } else {
            console.log("[OllamaStream] Unrecognized JSON format:", data);
          }
        } catch (e) {
          console.warn("Failed to parse NDJSON line from Ollama:", line);
        }
      }
    }
  } catch (error) {
    if (error.name === 'AbortError') {
      if (callbacks.onAbort) callbacks.onAbort();
    } else {
      callbacks.onError(error);
    }
  }
}

async function test() {
    console.log("Starting streamFromOllama test...");
    
    const config = {
        baseUrl: 'http://localhost:11434',
        model: 'llama3.1',
        temperature: 0.7
    };
    
    const history = [{ role: 'user', content: 'Say hello in one word.' }];
    
    let buffer = '';
    
    await streamFromOllama(history, config, {
        onFirstToken: () => console.log("onFirstToken"),
        onChunk: (c) => {
            console.log("onChunk:", c);
            buffer += c;
        },
        onComplete: () => console.log("onComplete, total:", buffer),
        onError: (e) => console.log("onError:", e),
        onAbort: () => console.log("onAbort")
    });
}

test();
