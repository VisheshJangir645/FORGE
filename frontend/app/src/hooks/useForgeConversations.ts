import { useCallback, useEffect, useState } from "react";
import type { ChatMessage, Conversation } from "../types/forge";

const CONVS_KEY = "forge-conversations-v1";

export function makeId(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

function createEmptyConversation(model: string, agent: string): Conversation {
  return {
    id: makeId(),
    title: "New chat",
    messages: [],
    model,
    agent,
    updatedAt: Date.now(),
  };
}

export function deriveTitle(text: string): string {
  const clean = text
    .replace(/```[\s\S]*?```/g, "")
    .replace(/[`*~_>#]/g, "")
    .trim();
  if (!clean) return "New chat";
  return clean.length > 36 ? `${clean.slice(0, 36)}...` : clean;
}

export function useForgeConversations(defaultModel: string, defaultAgent: string) {
  const [conversations, setConversations] = useState<Record<string, Conversation>>({});
  const [activeId, setActiveId] = useState<string>("");
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    let loaded: Record<string, Conversation> = {};
    try {
      const raw = localStorage.getItem(CONVS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") loaded = parsed;
      }
    } catch {
      // Ignore corrupt storage
    }

    const keys = Object.keys(loaded);
    if (keys.length > 0) {
      const sorted = keys.sort((a, b) => loaded[b].updatedAt - loaded[a].updatedAt);
      setConversations(loaded);
      setActiveId(sorted[0]);
    } else {
      const fresh = createEmptyConversation(defaultModel, defaultAgent);
      setConversations({ [fresh.id]: fresh });
      setActiveId(fresh.id);
    }
    setHydrated(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    const timer = window.setTimeout(() => {
      try {
        localStorage.setItem(CONVS_KEY, JSON.stringify(conversations));
      } catch {
        // Ignore quota errors
      }
    }, 250);
    return () => window.clearTimeout(timer);
  }, [conversations, hydrated]);

  const startNewChat = useCallback((model: string, agent: string) => {
    const fresh = createEmptyConversation(model, agent);
    setConversations((prev) => ({ ...prev, [fresh.id]: fresh }));
    setActiveId(fresh.id);
    return fresh.id;
  }, []);

  const updateMessages = useCallback((convId: string, messages: ChatMessage[], title?: string) => {
    setConversations((prev) => {
      const existing = prev[convId];
      if (!existing) return prev;
      return {
        ...prev,
        [convId]: {
          ...existing,
          messages,
          title: title ?? existing.title,
          updatedAt: Date.now(),
        },
      };
    });
  }, []);

  const deleteConversation = useCallback(
    (id: string) => {
      const remaining = Object.keys(conversations).filter((k) => k !== id);
      if (remaining.length === 0) {
        const fresh = createEmptyConversation(defaultModel, defaultAgent);
        setConversations({ [fresh.id]: fresh });
        setActiveId(fresh.id);
        return;
      }
      const next = { ...conversations };
      delete next[id];
      setConversations(next);
      if (id === activeId) {
        const sorted = remaining.sort((a, b) => next[b].updatedAt - next[a].updatedAt);
        setActiveId(sorted[0]);
      }
    },
    [conversations, activeId, defaultModel, defaultAgent],
  );

  const clearAllConversations = useCallback(() => {
    const fresh = createEmptyConversation(defaultModel, defaultAgent);
    setConversations({ [fresh.id]: fresh });
    setActiveId(fresh.id);
  }, [defaultModel, defaultAgent]);

  return {
    conversations,
    activeId,
    setActiveId,
    startNewChat,
    updateMessages,
    deleteConversation,
    clearAllConversations,
    hydrated,
  };
}
