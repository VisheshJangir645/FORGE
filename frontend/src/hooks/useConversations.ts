import { useState, useEffect, useCallback } from 'react';
import type { Message } from '../api/ollamaStream';

export interface Conversation {
  id: string;
  title: string | null;
  messages: Message[];
  updatedAt: number;
}

const NEW_KEY = 'assistant-conversations';
const OLD_KEY = 'assistant-history';

function generateId() {
  return Date.now().toString(36) + Math.random().toString(36).substring(2, 7);
}

export function useConversations() {
  const [conversations, setConversations] = useState<Record<string, Conversation>>({});
  const [activeId, setActiveId] = useState<string>('');
  const [isLoaded, setIsLoaded] = useState(false);

  useEffect(() => {
    let initialConversations: Record<string, Conversation> = {};
    let initialActiveId = '';

    // Check for new schema
    try {
      const stored = localStorage.getItem(NEW_KEY);
      if (stored) {
        initialConversations = JSON.parse(stored);
      } else {
        // Safe Migration
        try {
          const oldData = localStorage.getItem(OLD_KEY);
          if (oldData) {
            const parsedOld = JSON.parse(oldData);
            if (Array.isArray(parsedOld) && parsedOld.length > 0) {
              const newId = generateId();
              initialConversations = {
                [newId]: {
                  id: newId,
                  title: 'Previous Chat',
                  messages: parsedOld,
                  updatedAt: Date.now()
                }
              };
              // Write new schema before deleting old
              localStorage.setItem(NEW_KEY, JSON.stringify(initialConversations));
              localStorage.removeItem(OLD_KEY);
            }
          }
        } catch (migErr) {
          console.warn("Legacy history migration failed, skipping:", migErr);
        }
      }
    } catch (err) {
      console.warn("Failed to read conversations from localStorage:", err);
    }

    // Set initial active id
    const keys = Object.keys(initialConversations);
    if (keys.length > 0) {
      const sortedKeys = keys.sort((a, b) => initialConversations[b].updatedAt - initialConversations[a].updatedAt);
      initialActiveId = sortedKeys[0];
    } else {
      const newId = generateId();
      initialConversations[newId] = { id: newId, title: null, messages: [], updatedAt: Date.now() };
      initialActiveId = newId;
    }

    setConversations(initialConversations);
    setActiveId(initialActiveId);
    setIsLoaded(true);
  }, []);

  useEffect(() => {
    if (!isLoaded) return;
    try {
      localStorage.setItem(NEW_KEY, JSON.stringify(conversations));
    } catch (err) {
      console.warn("Failed to save conversations to localStorage (quota exceeded?)", err);
    }
  }, [conversations, isLoaded]);

  const updateConversation = useCallback((id: string, updates: Partial<Conversation>) => {
    setConversations(prev => {
      const existing = prev[id];
      if (!existing) return prev;
      return {
        ...prev,
        [id]: {
          ...existing,
          ...updates,
          updatedAt: Date.now()
        }
      };
    });
  }, []);

  const startNewConversation = useCallback(() => {
    const newId = generateId();
    setConversations(prev => ({
      ...prev,
      [newId]: { id: newId, title: null, messages: [], updatedAt: Date.now() }
    }));
    setActiveId(newId);
    return newId;
  }, []);

  const deleteConversation = useCallback((id: string) => {
    setConversations(prev => {
      const next = { ...prev };
      delete next[id];
      const remainingKeys = Object.keys(next);
      
      if (remainingKeys.length === 0) {
        const newId = generateId();
        next[newId] = { id: newId, title: null, messages: [], updatedAt: Date.now() };
        setActiveId(newId);
      } else if (id === activeId) {
        // Fall back to most recent
        const sorted = remainingKeys.sort((a, b) => next[b].updatedAt - next[a].updatedAt);
        setActiveId(sorted[0]);
      }
      return next;
    });
  }, [activeId]);

  const clearAll = useCallback(() => {
    const newId = generateId();
    setConversations({
      [newId]: { id: newId, title: null, messages: [], updatedAt: Date.now() }
    });
    setActiveId(newId);
  }, []);

  return {
    conversations,
    activeId,
    setActiveId,
    updateConversation,
    startNewConversation,
    deleteConversation,
    clearAll,
    isLoaded
  };
}
