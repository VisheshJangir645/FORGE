import React, { useState, useEffect, useRef } from 'react';
import { AbstractFace } from './components/AbstractFace';
import { InputBar } from './components/InputBar';
import { OutputBox } from './components/OutputBox';
import { SettingsPanel } from './components/SettingsPanel';
import { Sidebar } from './components/Sidebar';
import { useSettings } from './hooks/useSettings';
import { useConversations } from './hooks/useConversations';
import type { AssistantState } from './types';
import { streamFromOllama, type Message } from './api/ollamaStream';
import shellStyles from './AssistantShell.module.css';

const generateTitle = (text: string) => {
  const plainText = text.replace(/```[\s\S]*?```/g, '') // remove code blocks
                        .replace(/[`*~_>#]/g, '') // remove basic markdown chars
                        .trim();
  const title = plainText.length > 0 ? plainText : 'New Chat';
  return title.length > 30 ? title.substring(0, 30) + '...' : title;
};

export const AssistantShell: React.FC = () => {
  const [assistantState, setAssistantState] = useState<AssistantState>('idle');
  const [responseText, setResponseText] = useState<string>('');
  const [isSettingsOpen, setIsSettingsOpen] = useState<boolean>(false);
  const [isSidebarOpen, setIsSidebarOpen] = useState<boolean>(false);
  const [healthStatus, setHealthStatus] = useState<'checking' | 'online' | 'offline'>('checking');
  
  const { settings, updateSetting } = useSettings();
  const { 
    conversations, 
    activeId, 
    setActiveId, 
    updateConversation, 
    startNewConversation, 
    deleteConversation, 
    clearAll,
    isLoaded
  } = useConversations();

  const activeConversation = conversations[activeId];
  const history = activeConversation ? activeConversation.messages : [];

  const errorTimeoutRef = useRef<number | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  
  const scrollRef = useRef<HTMLDivElement>(null);
  const isUserScrolledUpRef = useRef<boolean>(false);

  const isBusy = assistantState === 'thinking' || assistantState === 'responding';

  const handleScroll = () => {
    if (!scrollRef.current) return;
    const { scrollTop, scrollHeight, clientHeight } = scrollRef.current;
    // User is considered scrolled up if they are more than 100px from the bottom
    isUserScrolledUpRef.current = scrollHeight - scrollTop - clientHeight > 100;
  };

  const scrollToBottom = () => {
    if (!scrollRef.current) return;
    if (isUserScrolledUpRef.current) return;
    
    // Use requestAnimationFrame to throttle and let the DOM paint first
    requestAnimationFrame(() => {
      if (scrollRef.current) {
        scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
      }
    });
  };

  // Auto-scroll when history or responseText changes (streaming)
  useEffect(() => {
    scrollToBottom();
  }, [history, responseText]);

  const checkHealth = React.useCallback(async () => {
    setHealthStatus('checking');
    try {
      const res = await fetch(`${settings.baseUrl}/api/tags`);
      if (res.ok) {
        setHealthStatus('online');
      } else {
        setHealthStatus('offline');
      }
    } catch (e) {
      setHealthStatus('offline');
    }
  }, [settings.baseUrl]);

  useEffect(() => {
    checkHealth();
  }, [checkHealth]);

  useEffect(() => {
    return () => {
      if (errorTimeoutRef.current) window.clearTimeout(errorTimeoutRef.current);
      if (abortControllerRef.current) abortControllerRef.current.abort();
    };
  }, []);

  const setFaceState = (newState: AssistantState) => {
    if (errorTimeoutRef.current) {
      window.clearTimeout(errorTimeoutRef.current);
      errorTimeoutRef.current = null;
    }
    setAssistantState(newState);
  };

  const handleCancel = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
  };

  const handleSelectConversation = (id: string) => {
    if (id === activeId) return;
    if (isBusy && abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    setActiveId(id);
    setResponseText('');
    setFaceState('idle');
  };

  const handleNewConversation = () => {
    if (isBusy && abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    startNewConversation();
    setResponseText('');
    setFaceState('idle');
  };

  /**
   * Shared streaming helper — executes an Ollama stream request with standardized
   * callbacks for state management, response accumulation, error handling, and cancellation.
   * Both handlePromptSubmit and handleRegenerate delegate to this.
   */
  const executeStream = async (baseHistory: Message[]) => {
    isUserScrolledUpRef.current = false;
    setFaceState('thinking');
    setResponseText('');

    abortControllerRef.current = new AbortController();

    let fullResponse = '';

    const payloadHistory = [...baseHistory];
    if (settings.systemPrompt.trim()) {
      payloadHistory.unshift({ role: 'system', content: settings.systemPrompt.trim() });
    }

    const currentActiveId = activeId;

    await streamFromOllama(
      payloadHistory, 
      settings,
      {
        onFirstToken: () => setFaceState('responding'),
        onChunk: (chunk: string) => {
          fullResponse += chunk;
          if (currentActiveId === activeId) {
            setResponseText(fullResponse);
          }
        },
        onComplete: () => {
          updateConversation(currentActiveId, { messages: [...baseHistory, { role: 'assistant', content: fullResponse }] });
          if (currentActiveId === activeId) {
            setResponseText('');
            setFaceState('idle');
          }
        },
        onError: (err) => {
          console.error(err);
          if (currentActiveId === activeId) {
            setResponseText(err.message || 'Error occurred');
            setFaceState('error');
            errorTimeoutRef.current = window.setTimeout(() => {
              setAssistantState((current) => current === 'error' ? 'idle' : current);
            }, 2000);
          }
        },
        onAbort: () => {
          updateConversation(currentActiveId, { messages: [...baseHistory, { role: 'assistant', content: fullResponse + '\n\n*[Cancelled]*' }] });
          if (currentActiveId === activeId) {
            setResponseText('');
            setFaceState('idle');
          }
        }
      }, 
      abortControllerRef.current.signal
    );
  };

  const handleRegenerate = async () => {
    if (history.length === 0) return;
    const lastMsg = history[history.length - 1];
    if (lastMsg.role !== 'assistant') return;

    const poppedHistory = history.slice(0, -1);
    updateConversation(activeId, { messages: poppedHistory });

    await executeStream(poppedHistory);
  };

  const handlePromptSubmit = async (prompt: string) => {
    const trimmedPrompt = prompt.trim();
    if (!trimmedPrompt) return;

    const newUserMsg: Message = { role: 'user', content: trimmedPrompt };
    const nextHistory = [...history, newUserMsg];

    // Title generation on first prompt
    if (history.length === 0 && !activeConversation?.title) {
      updateConversation(activeId, { title: generateTitle(trimmedPrompt) });
    }

    updateConversation(activeId, { messages: nextHistory });

    await executeStream(nextHistory);
  };

  if (!isLoaded) return null; // Wait for initial state to load

  return (
    <div className={shellStyles.container}>
      {/* Sidebar Toggle Hamburger */}
      <button 
        className={`${shellStyles.iconButton} ${shellStyles.leftIcon}`}
        onClick={() => { setIsSidebarOpen(true); setIsSettingsOpen(false); }}
        title="History"
      >
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <line x1="3" y1="12" x2="21" y2="12"></line>
          <line x1="3" y1="6" x2="21" y2="6"></line>
          <line x1="3" y1="18" x2="21" y2="18"></line>
        </svg>
      </button>

      {/* Settings Toggle Gear & Health */}
      <div className={`${shellStyles.iconButton} ${shellStyles.rightIcon}`} style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
        <button
          onClick={checkHealth}
          title={healthStatus === 'online' ? 'Ollama Connected' : healthStatus === 'offline' ? 'Ollama Offline' : 'Checking connection...'}
          style={{
            background: 'none',
            border: 'none',
            cursor: 'pointer',
            padding: '4px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center'
          }}
        >
          <div style={{
            width: '8px',
            height: '8px',
            borderRadius: '50%',
            backgroundColor: healthStatus === 'online' ? '#2ecc71' : healthStatus === 'offline' ? '#e74c3c' : '#f1c40f',
            boxShadow: healthStatus === 'online' ? '0 0 8px rgba(46, 204, 113, 0.5)' : 'none',
            transition: 'background-color 0.3s ease'
          }} />
        </button>

        <button 
          onClick={() => { setIsSettingsOpen(true); setIsSidebarOpen(false); }}
          title="Settings"
          style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', padding: 0, display: 'flex' }}
        >
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="3"></circle>
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"></path>
          </svg>
        </button>
      </div>

      <AbstractFace state={assistantState} />
      
      <div className={shellStyles.scrollArea} ref={scrollRef} onScroll={handleScroll}>
        <OutputBox history={history} activeText={responseText} state={assistantState} onRegenerate={handleRegenerate} />
      </div>

      <InputBar state={assistantState} onSubmit={handlePromptSubmit} onCancel={handleCancel} />
      
      <SettingsPanel 
        isOpen={isSettingsOpen} 
        onClose={() => setIsSettingsOpen(false)} 
        settings={settings}
        updateSetting={updateSetting}
      />

      <Sidebar 
        isOpen={isSidebarOpen} 
        onClose={() => setIsSidebarOpen(false)}
        conversations={conversations}
        activeId={activeId}
        onSelectConversation={handleSelectConversation}
        onNewConversation={handleNewConversation}
        onDeleteConversation={deleteConversation}
        onClearAll={clearAll}
      />
    </div>
  );
};
