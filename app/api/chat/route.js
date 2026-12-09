import { NextResponse } from 'next/server';
import { askQuestion, ChatUnavailable } from '../../../lib/chat-core.js';

export const runtime = 'nodejs';
export const maxDuration = 30;

export async function POST(req) {
  let body;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }
  try {
    const out = await askQuestion(body?.question);
    // Only what the client needs; the raw model reply stays server-side.
    const { answered, answer, filters, result, unsupported, usage } = out;
    return NextResponse.json({ answered, answer, filters, result, unsupported, usage });
  } catch (e) {
    if (e instanceof ChatUnavailable) {
      return NextResponse.json(
        { unavailable: true, error: 'Chat is unavailable right now. The manual filters above still work.' },
        { status: 503 },
      );
    }
    return NextResponse.json({ error: e.message || 'Something went wrong.' }, { status: 400 });
  }
}
