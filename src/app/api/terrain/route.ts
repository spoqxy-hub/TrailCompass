import { NextRequest } from 'next/server';

export async function GET(request: NextRequest) {
  const q = request.nextUrl.searchParams;
  const [z, x, y] = ['z', 'x', 'y'].map((key) => Number(q.get(key) ?? 'NaN'));
  if (
    ![z, x, y].every(Number.isInteger) ||
    z < 11 ||
    z > 14 ||
    x < 0 ||
    y < 0 ||
    x >= 2 ** z ||
    y >= 2 ** z
  )
    return new Response('Invalid tile', { status: 400 });
  try {
    const result = await fetch(
      `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`,
      { signal: AbortSignal.timeout(12000), next: { revalidate: 86400 } },
    );
    if (!result.ok || !result.headers.get('content-type')?.includes('image/png'))
      return new Response(null, { status: 502 });
    return new Response(result.body, {
      headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' },
    });
  } catch {
    return new Response(null, { status: 503 });
  }
}
