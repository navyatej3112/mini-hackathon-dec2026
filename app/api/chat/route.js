import { NextResponse } from 'next/server';
import { askQuestion, ChatUnavailable, publicReply } from '../../../lib/chat-core.js';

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
    return NextResponse.json(publicReply(await askQuestion(body?.question, { context: body?.context })));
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
