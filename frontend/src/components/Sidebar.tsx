import React from 'react';
import styles from './Sidebar.module.css';
import type { Conversation } from '../hooks/useConversations';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  conversations: Record<string, Conversation>;
  activeId: string;
  onSelectConversation: (id: string) => void;
  onNewConversation: () => void;
  onDeleteConversation: (id: string) => void;
  onClearAll: () => void;
}

export const Sidebar: React.FC<Props> = ({ 
  isOpen, 
  onClose, 
  conversations, 
  activeId, 
  onSelectConversation,
  onNewConversation,
  onDeleteConversation,
  onClearAll
}) => {
  React.useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isOpen) {
        onClose();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const sortedConversations = Object.values(conversations).sort((a, b) => b.updatedAt - a.updatedAt);

  const handleClearAll = () => {
    if (window.confirm("Are you sure you want to delete all conversations? This action cannot be undone.")) {
      onClearAll();
    }
  };

  return (
    <>
      <div className={styles.backdrop} onClick={onClose} />
      <div className={styles.drawer}>
        <div className={styles.header}>
          <h2>History</h2>
          <button className={styles.closeButton} onClick={onClose}>&times;</button>
        </div>

        <button className={styles.newButton} onClick={onNewConversation}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <line x1="12" y1="5" x2="12" y2="19"></line>
            <line x1="5" y1="12" x2="19" y2="12"></line>
          </svg>
          New Conversation
        </button>

        <div className={styles.list}>
          {sortedConversations.map(conv => (
            <div 
              key={conv.id} 
              className={`${styles.item} ${conv.id === activeId ? styles.active : ''}`}
              onClick={() => onSelectConversation(conv.id)}
            >
              <div className={styles.itemTitle}>
                {conv.title || 'New Chat'}
              </div>
              <button 
                className={styles.deleteBtn} 
                onClick={(e) => {
                  e.stopPropagation();
                  onDeleteConversation(conv.id);
                }}
                title="Delete conversation"
              >
                &times;
              </button>
            </div>
          ))}
        </div>

        {sortedConversations.length > 0 && (
          <div className={styles.footer}>
            <button className={styles.clearAllButton} onClick={handleClearAll}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ marginRight: '6px' }}>
                <polyline points="3 6 5 6 21 6"></polyline>
                <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
              </svg>
              Clear All
            </button>
          </div>
        )}
      </div>
    </>
  );
};
