import type { Conversation, ConversationMessage } from '../models/book.models';
import { escapeHtml } from './block-maps';

export function conversationFirstSender(conversation: Conversation): string | undefined {
  return conversation.messages.find(message => message.sender.trim())?.sender.trim();
}

export function conversationRows(conversation: Conversation) {
  const messages = conversation.messages.filter(message => message.text.trim());
  const firstSender = conversationFirstSender(conversation);
  return messages.map(message => ({
    ...message,
    outgoing: !!firstSender && message.sender.trim() === firstSender,
  }));
}

export function conversationLabel(message: ConversationMessage): string {
  return [message.sender.trim(), message.time.trim()].filter(Boolean).join(' · ');
}

export function conversationHtml(conversation: Conversation): string {
  const rows = conversationRows(conversation);
  if (!rows.length) return '';
  const bubbles = conversation.style === 'bubbles';
  return `<div class="kp-chat${bubbles ? ' kp-chat--bubbles' : ''}">${rows.map(message => {
    const label = escapeHtml(conversationLabel(message));
    const body = escapeHtml(message.text).replace(/\r\n|\r|\n/g, '<br />');
    const direction = bubbles && message.outgoing ? ' kp-chat__message--outgoing' : '';
    return `<p class="kp-chat__message${direction}">${label ? `<strong>${label}</strong>${bubbles ? '<br />' : ': '}` : ''}${body}</p>`;
  }).join('')}</div>`;
}

export const conversationCss = `
.kp-chat { margin: 1em 0; }
.kp-chat .kp-chat__message {
  margin: 0 0 0.35em;
  padding: 0;
  text-align: start;
  text-indent: 0;
  overflow-wrap: anywhere;
  break-inside: avoid;
  page-break-inside: avoid;
}
.kp-chat--bubbles .kp-chat__message {
  box-sizing: border-box;
  width: fit-content;
  max-width: 85%;
  margin-inline-end: auto;
  padding: 0.4em 0.75em;
  border: thin solid #858585;
  border-radius: 0.8em 0.8em 0.8em 0.2em;
}
.kp-chat--bubbles .kp-chat__message--outgoing {
  margin-inline-start: auto;
  margin-inline-end: 0;
  border-radius: 0.8em 0.8em 0.2em 0.8em;
}
.kp-chat--bubbles strong { font-size: 0.85em; }
`;
