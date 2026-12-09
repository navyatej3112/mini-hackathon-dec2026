'use client';

import { useEffect, useRef, useState } from 'react';

const num = (n) => Math.round(n).toLocaleString('en-US');

const PROMPTS = [
  'Which city had the highest median sale price in 2025?',
  'Compare Raleigh and Cary at or below $500K in 2026.',
  'How did homes built since 2020 sell in Apex and Holly Springs in 2025?',
  'How many homes sold in Wake Forest under $400K in 2024?',
];

const INTRO = [
  "Hi, I'm the Wake Home Sales Assistant.",
  'Ask me about recorded one-family home sales in Wake County, NC: how many sold, median prices, price per square foot, home size and year built, by city, sale date, price range or build year.',
  'I turn your question into search filters and update the dashboard. Every number comes straight from the county records, not from the AI.',
];

// Floating chat launcher + pop-up window. `onAnswer(body)` receives a chat
// response that carries filters + result, so the page can show it.
// `getContext()` returns { filters, charts } for the results on screen (the filters that
// produced them, not unsaved edits), or null before the first search.
export default function ChatWidget({ onAnswer, getContext }) {
  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState('');
  const [messages, setMessages] = useState([]);
  const [asking, setAsking] = useState(false);
  const [tokens, setTokens] = useState(0);
  const thread = useRef(null);
  const input = useRef(null);
  const launcher = useRef(null);

  // Keep the intro in view until the conversation starts, then follow it.
  useEffect(() => {
    if (!messages.length && !asking) return;
    thread.current?.scrollTo({ top: thread.current.scrollHeight, behavior: 'smooth' });
  }, [messages, asking, open]);

  useEffect(() => {
    if (!open) return;
    input.current?.focus();
    const esc = (e) => {
      if (e.key === 'Escape') { setOpen(false); launcher.current?.focus(); }
    };
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [open]);

  async function ask(q) {
    const text = (q ?? question).trim();
    if (!text || asking) return;
    setQuestion('');
    setAsking(true);
    setMessages((m) => [...m, { role: 'user', text }]);
    let reply;
    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: text, context: getContext?.() ?? null }),
      });
      const body = await res.json();
      if (!res.ok) {
        reply = { role: 'bot', error: body.error || 'Chat failed.' };
      } else {
        const used = body.usage?.total_tokens || 0;
        setTokens((t) => t + used);
        const applied = body.answered && !!body.result;
        reply = { role: 'bot', text: body.answer, applied, tokens: used };
        if (applied) onAnswer?.(body);
      }
    } catch {
      reply = { role: 'bot', error: 'Chat is unavailable right now. The search and charts still work.' };
    } finally {
      setMessages((m) => [...m, reply]);
      setAsking(false);
    }
  }

  return (
    <>
      {open && (
        <section className="cw-panel" role="dialog" aria-label="Wake Home Sales Assistant">
          <header className="cw-head">
            <img src="/chat-logo.png" alt="" width="36" height="36" />
            <div>
              <h2>Wake Home Sales Assistant</h2>
              <p><span className="cw-dot" aria-hidden="true" />Answers from Wake County records</p>
            </div>
            <button type="button" className="cw-close" aria-label="Close chat" onClick={() => { setOpen(false); launcher.current?.focus(); }}>×</button>
          </header>

          <div className="cw-thread" ref={thread} aria-live="polite">
            <div className="msg bot intro">
              {INTRO.map((p) => <p key={p}>{p}</p>)}
            </div>
            {messages.length === 0 && (
              <div className="cw-prompts">
                <span className="field-label">Try one of these</span>
                {PROMPTS.map((p) => (
                  <button key={p} type="button" className="example" onClick={() => ask(p)} disabled={asking}>{p}</button>
                ))}
              </div>
            )}
            {messages.map((m, i) => (
              <div key={i} className={`msg ${m.role}`}>
                {m.error ? <p className="error">{m.error}</p> : m.text.split('\n\n').map((p, j) => <p key={j}>{p}</p>)}
                {m.applied && <p className="msg-note">Results updated to match.{m.tokens ? ` · ${num(m.tokens)} tokens` : ''}</p>}
              </div>
            ))}
            {asking && <div className="msg bot typing" aria-label="Thinking"><span /><span /><span /></div>}
          </div>

          <form className="cw-form" onSubmit={(e) => { e.preventDefault(); ask(); }}>
            <textarea ref={input} rows={2} value={question} maxLength={500} placeholder="Ask about Wake County home sales…"
              onChange={(e) => setQuestion(e.target.value)} aria-label="Your question"
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ask(); } }} />
            <div className="chat-foot">
              <span className="hint">{tokens ? `${num(tokens)} tokens this session` : 'Enter to send · Shift+Enter for a new line'}</span>
              <button type="submit" disabled={asking || !question.trim()}>{asking ? 'Asking…' : 'Ask'}</button>
            </div>
          </form>
        </section>
      )}

      <button type="button" ref={launcher} className={open ? 'cw-launcher open' : 'cw-launcher'}
        aria-label={open ? 'Close chat' : 'Open chat assistant'} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {open ? <span className="cw-x" aria-hidden="true">×</span> : <img src="/chat-logo.png" alt="" width="60" height="60" />}
      </button>
    </>
  );
}
