import React, { memo } from 'react';
import ReactMarkdown from 'react-markdown';
import styles from './OutputBox.module.css';
import type { Message } from '../api/ollamaStream';
import { CodeBlock } from './CodeBlock';
import type { AssistantState } from '../types';
import { ErrorBoundary } from './ErrorBoundary';

const renderMarkdown = (content: string) => (
  <ReactMarkdown
    components={{
      code(props) {
        const { children, className, node, ...rest } = props;
        const match = /language-(\w+)/.exec(className || '');
        const isBlock = match || (typeof children === 'string' && children.includes('\n'));

        if (isBlock) {
          return (
            <CodeBlock 
              language={match ? match[1] : ''} 
              value={String(children).replace(/\n$/, '')} 
            />
          );
        }
        return (
          <code {...rest} className={className}>
            {children}
          </code>
        );
      }
    }}
  >
    {content}
  </ReactMarkdown>
);

interface MessageItemProps {
  msg: Message;
  onRegenerate?: () => void;
}

const MessageItem = memo(({ msg, onRegenerate }: MessageItemProps) => {
  return (
    <ErrorBoundary resetKey={msg.content}>
      <div className={styles.messageBlock} data-role={msg.role}>
        <div className={styles.roleLabel}>{msg.role === 'user' ? 'You' : 'Assistant'}</div>
        {renderMarkdown(msg.content)}
        
        {onRegenerate && (
          <div className={styles.regenerateWrapper}>
            <button className={styles.regenerateButton} onClick={onRegenerate} title="Regenerate response">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"></path>
                <polyline points="3 3 3 8 8 8"></polyline>
              </svg>
              Regenerate
            </button>
          </div>
        )}
      </div>
    </ErrorBoundary>
  );
});
MessageItem.displayName = 'MessageItem';

interface Props {
  history: Message[];
  activeText: string;
  state: AssistantState;
  onRegenerate?: () => void;
}

export const OutputBox: React.FC<Props> = ({ history, activeText, state, onRegenerate }) => {
  if (history.length === 0 && !activeText) {
    return (
      <div className={styles.emptyState}>
        <div className={styles.emptyContent}>
          <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 2L2 7l10 5 10-5-10-5z"></path>
            <path d="M2 17l10 5 10-5"></path>
            <path d="M2 12l10 5 10-5"></path>
          </svg>
          <p>Ready to assist</p>
        </div>
      </div>
    );
  }

  const isBusy = state === 'thinking' || state === 'responding';

  return (
    <div className={styles.container}>
      {history.map((msg, idx) => {
        const isLastAssistantMessage = idx === history.length - 1 && msg.role === 'assistant';
        const canRegenerate = isLastAssistantMessage && !isBusy;
        return (
          <MessageItem 
            key={idx} 
            msg={msg} 
            onRegenerate={canRegenerate ? onRegenerate : undefined} 
          />
        );
      })}
      
      {activeText && (
        <MessageItem 
          msg={{ role: 'assistant', content: activeText }}
        />
      )}
    </div>
  );
};
