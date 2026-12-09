import { NextResponse } from 'next/server';
import { runAnalysis } from '../../../lib/analysis.js';

export const runtime = 'nodejs';

export async function POST(req) {
  let body;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }
  const { filters, issues, result } = runAnalysis(body?.filters || {});
  if (issues.length) return NextResponse.json({ error: issues.join(' '), filters }, { status: 400 });
  return NextResponse.json({ filters, result });
}
