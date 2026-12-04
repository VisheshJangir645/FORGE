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

function persistConversations(data: Record<string, Conversation>) {
  try {
    localStorage.setItem(CONVS_KEY, JSON.stringify(data));
  } catch {
    // Ignore storage quota errors
  }
}

export function deriveTitle(text: string): string {
  const clean = text
    .replace(/```[\s\S]*?```/g, "")
    .replace(/[`*~>#]/g, "")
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
      const initial = { [fresh.id]: fresh };
      setConversations(initial);
      setActiveId(fresh.id);
    }
    setHydrated(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    persistConversations(conversations);
  }, [conversations, hydrated]);

  const startNewChat = useCallback((model: string, agent: string) => {
    const fresh = createEmptyConversation(model, agent);
    setConversations((prev) => {
      const next = { ...prev, [fresh.id]: fresh };
      persistConversations(next);
      return next;
    });
    setActiveId(fresh.id);
    return fresh.id;
  }, []);

  const updateMessages = useCallback((convId: string, messages: ChatMessage[], title?: string) => {
    setConversations((prev) => {
      const existing = prev[convId];
      if (!existing) return prev;
      const next = {
        ...prev,
        [convId]: {
          ...existing,
          messages,
          title: title ?? existing.title,
          updatedAt: Date.now(),
        },
      };
      persistConversations(next);
      return next;
    });
  }, []);

  const deleteConversation = useCallback(
    (id: string) => {
      setConversations((prev) => {
        const remaining = Object.keys(prev).filter((k) => k !== id);
        if (remaining.length === 0) {
          const fresh = createEmptyConversation(defaultModel, defaultAgent);
          const next = { [fresh.id]: fresh };
          persistConversations(next);
          setActiveId(fresh.id);
          return next;
        }
        const next = { ...prev };
        delete next[id];
        persistConversations(next);
        setActiveId((curr) => {
          if (curr !== id) return curr;
          const sorted = remaining.sort((a, b) => next[b].updatedAt - next[a].updatedAt);
          return sorted[0];
        });
        return next;
      });
    },
    [defaultModel, defaultAgent],
  );

  const clearAllConversations = useCallback(() => {
    const fresh = createEmptyConversation(defaultModel, defaultAgent);
    const next = { [fresh.id]: fresh };
    persistConversations(next);
    setConversations(next);
    setActiveId(fresh.id);
  }, [defaultModel, defaultAgent]);

  const forkConversation = useCallback((sourceId: string, upToIndex: number) => {
    const forkedId = makeId();
    setConversations((prev) => {
      const source = prev[sourceId];
      if (!source) return prev;
      const forked = {
        ...source,
        id: forkedId,
        title: source.title.endsWith("(fork)") ? source.title : `${source.title} (fork)`,
        messages: source.messages.slice(0, upToIndex + 1),
        updatedAt: Date.now(),
      };
      const next = { ...prev, [forkedId]: forked };
      persistConversations(next);
      return next;
    });
    setActiveId(forkedId);
    return forkedId;
  }, []);

  return {
    conversations,
    activeId,
    setActiveId,
    startNewChat,
    updateMessages,
    deleteConversation,
    clearAllConversations,
    forkConversation,
    hydrated,
  };
}
