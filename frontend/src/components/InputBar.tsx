import React, { useState } from 'react';
import styles from './InputBar.module.css';
import type { AssistantState } from '../types';

interface Props {
  state: AssistantState;
  onSubmit: (prompt: string) => void;
  onCancel: () => void;
}

export const InputBar: React.FC<Props> = ({ state, onSubmit, onCancel }) => {
  const [text, setText] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = text.trim();
    if (trimmed && (state === 'idle' || state === 'error')) {
      onSubmit(trimmed);
      setText('');
    }
  };

  const isBusy = state === 'thinking' || state === 'responding';

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      const trimmed = text.trim();
      if (trimmed && !isBusy && (state === 'idle' || state === 'error')) {
        onSubmit(trimmed);
        setText('');
      }
    }
  };

  return (
    <div className={styles.container}>
      <form className={styles.pill} onSubmit={handleSubmit}>
        <textarea
          className={styles.input}
          placeholder="Ask me to build something... (Shift+Enter for newline)"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={handleKeyDown}
          disabled={isBusy}
          maxLength={2000}
          rows={1}
        />
        
        {isBusy ? (
          <button type="button" className={styles.button} onClick={onCancel} title="Stop Generating">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
              <rect x="6" y="6" width="12" height="12"></rect>
            </svg>
          </button>
        ) : (
          <button type="submit" className={styles.button} disabled={!text.trim()} title="Send Message">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <line x1="22" y1="2" x2="11" y2="13"></line>
              <polygon points="22 2 15 22 11 13 2 9 22 2"></polygon>
            </svg>
          </button>
        )}
      </form>
    </div>
  );
};
