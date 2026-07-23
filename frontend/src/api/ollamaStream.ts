export interface Message {
  role: 'user' | 'assistant' | 'system';
  content: string;
}

export interface StreamCallbacks {
  onFirstToken?: () => void;
  onChunk: (chunk: string) => void;
  onComplete: () => void;
  onError: (error: Error) => void;
  onAbort?: () => void;
}

export interface OllamaConfig {
  baseUrl: string;
  model: string;
  temperature?: number;
}

// IMPORTANT: If running Ollama on a different origin than the frontend, 
// you must configure the OLLAMA_ORIGINS environment variable for Ollama to prevent CORS errors.

export async function streamFromOllama(
  history: Message[],
  config: OllamaConfig,
  callbacks: StreamCallbacks,
  signal?: AbortSignal
) {
  try {
    const payload = {
      model: config.model,
      messages: history,
      stream: true,
      options: {
        temperature: config.temperature ?? 0.7
      }
    };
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
      let errorMessage = `Ollama HTTP Error: ${response.status} - ${response.statusText}`;
      try {
        const errorBody = await response.json();
        if (errorBody && errorBody.error) {
          if (errorBody.error.toLowerCase().includes('not found')) {
            errorMessage = `Model '${config.model}' not found — run \`ollama pull ${config.model}\``;
          } else {
            errorMessage = errorBody.error;
          }
        }
      } catch (e) {
        // Fallback to HTTP status if body is not JSON
      }
      throw new Error(errorMessage);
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
        // Flush any remaining buffer
        if (buffer.trim()) {
            try {
                const data = JSON.parse(buffer);
                if (data.message && data.message.content) {
                    console.log("[OllamaStream] Parsed final chunk content:", data.message.content);
                    callbacks.onChunk(data.message.content);
                } else if (data.response) {
                    console.log("[OllamaStream] Found .response instead of .message.content in final chunk!");
                    callbacks.onChunk(data.response);
                }
            } catch (e) {
                console.warn("Failed to parse final NDJSON line:", buffer);
            }
        }
        console.log("[OllamaStream] Stream complete.");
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
          }
        } catch (e) {
          console.warn("Failed to parse NDJSON line from Ollama:", line);
        }
      }
    }
  } catch (error: any) {
    if (error.name === 'AbortError') {
      if (callbacks.onAbort) callbacks.onAbort();
    } else if (error.name === 'TypeError') {
      // TypeError in fetch usually means a network error (Connection Refused or CORS)
      callbacks.onError(new Error("Can't reach Ollama — is it running on localhost:11434?"));
    } else {
      callbacks.onError(error);
    }
  }
}
