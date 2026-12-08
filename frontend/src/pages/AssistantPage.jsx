import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAction } from '../hooks/useAsync.js';
import { aiApi, bookingApi } from '../services/endpoints.js';
import { formatDateTime, formatMoney, newIdempotencyKey } from '../utils/format.js';
import { AiBadge, Alert, Button, Card, Input, Modal, PageHeader, Stars } from '../components/ui.jsx';

/**
 * Booking assistant chat. The assistant only SUGGESTS real options from our
 * database. Booking happens when the customer presses "Book" and confirms,
 * through the same POST /bookings endpoint as the normal booking page.
 */
export default function AssistantPage() {
  const [conversationId, setConversationId] = useState(null);
  const [messages, setMessages] = useState([
    { role: 'assistant', content: 'Hi! Tell me what you need fixed or done, where, and when. I will find available professionals for you.' },
  ]);
  const [input, setInput] = useState('');
  const [confirm, setConfirm] = useState(null);
  const chat = useAction();
  const endRef = useRef(null);

  useEffect(() => endRef.current?.scrollIntoView({ behavior: 'smooth' }), [messages]);

  const send = async (e) => {
    e.preventDefault();
    const text = input.trim();
    if (!text) return;
    setInput('');
    setMessages((m) => [...m, { role: 'user', content: text }]);
    const result = await chat.run(() => aiApi.chat({ conversationId: conversationId ?? undefined, message: text }));
    if (result) {
      setConversationId(result.conversationId);
      setMessages((m) => [...m, { role: 'assistant', content: result.reply, recommendations: result.recommendations }]);
    }
  };

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        title={
          <span className="flex items-center gap-2">
            Booking assistant <AiBadge />
          </span>
        }
        subtitle="Suggestions come from real availability. Nothing is booked until you confirm."
        actions={
          conversationId && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setConversationId(null);
                setMessages((m) => m.slice(0, 1));
              }}
            >
              New chat
            </Button>
          )
        }
      />
      <Card className="flex h-[60vh] flex-col p-0">
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {messages.map((m, i) => (
            <div key={i} className={m.role === 'user' ? 'flex justify-end' : ''}>
              <div className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm ${m.role === 'user' ? 'bg-brand-600 text-white' : 'bg-slate-100 text-slate-800'}`}>
                <p className="whitespace-pre-line">{m.content}</p>
              </div>
              {m.recommendations?.length > 0 && (
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  {m.recommendations.map((r) => (
                    <div key={r.providerId} className="rounded-xl border border-slate-200 bg-white p-4 text-sm shadow-sm">
                      <p className="font-semibold">{r.businessName}</p>
                      <p className="text-xs text-slate-500">
                        {r.city} · <Stars value={r.averageRating} /> {r.averageRating.toFixed(1)} ({r.reviewCount})
                      </p>
                      <p className="mt-2">
                        {r.serviceName} · <span className="font-semibold">{formatMoney(r.price)}</span>
                      </p>
                      <p className="text-slate-600">{formatDateTime(r.suggestedSlot.startTime)}</p>
                      {r.reason && <p className="mt-1 text-xs text-slate-500">{r.reason}</p>}
                      <Button size="sm" className="mt-3" onClick={() => setConfirm(r)}>
                        Book this
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
          {chat.busy && <p className="text-sm text-slate-500">Assistant is thinking…</p>}
          <div ref={endRef} />
        </div>
        <form onSubmit={send} className="flex gap-2 border-t border-slate-200 p-3">
          <Input value={input} maxLength={1000} onChange={(e) => setInput(e.target.value)} placeholder="e.g. Need a deep cleaning in Pune this weekend under ₹2000" aria-label="Message" />
          <Button type="submit" busy={chat.busy} disabled={!input.trim()}>
            Send
          </Button>
        </form>
      </Card>
      <div className="mt-3">
        <Alert>{chat.error}</Alert>
      </div>
      {confirm && <ConfirmBooking option={confirm} onClose={() => setConfirm(null)} />}
    </div>
  );
}

function ConfirmBooking({ option, onClose }) {
  const navigate = useNavigate();
  const [description, setDescription] = useState('');
  const action = useAction();
  const key = useRef(newIdempotencyKey());

  const book = async () => {
    const booking = await action.run(() =>
      bookingApi.create({ slotId: option.suggestedSlot.slotId, serviceId: option.serviceId, ...(description.trim() && { description: description.trim() }) }, key.current),
    );
    if (booking) navigate(`/bookings/${booking.id}`, { state: { justBooked: true } });
  };

  return (
    <Modal title="Confirm booking request" onClose={onClose}>
      <div className="space-y-2 text-sm">
        <p>
          <span className="font-medium">{option.serviceName}</span> with {option.businessName}
        </p>
        <p>{formatDateTime(option.suggestedSlot.startTime)}</p>
        <p className="font-semibold">{formatMoney(option.price)}</p>
        <Input placeholder="Short description of the job (optional)" value={description} maxLength={2000} onChange={(e) => setDescription(e.target.value)} />
        <Alert>{action.error && `${action.error} You can ask the assistant for other times.`}</Alert>
      </div>
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button busy={action.busy} onClick={book}>
          Confirm and request
        </Button>
      </div>
    </Modal>
  );
}
