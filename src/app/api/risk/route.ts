import { awsConfig, runSageMaker, subject } from '@/lib/server/aws';
import { conditions } from '@/lib/server/validation';
import { riskLevel } from '@/lib/trail';
export async function POST(req: Request) {
  if (!(await subject(req))) return Response.json({ error: 'Sign in required' }, { status: 401 });
  const body = conditions.safeParse(await req.json().catch(() => null));
  if (!body.success) return Response.json({ error: 'Invalid weather or terrain input' }, { status: 400 });
  const cfg = awsConfig();
  if (cfg.sagemakerEndpoint && cfg.enabled) {
    try {
      const r = await runSageMaker(body.data);
      if (r.level !== null) return Response.json({ level: r.level, source: 'Amazon SageMaker' });
      return Response.json({ level: riskLevel(body.data), source: 'Local estimate', sageMakerError: 'SageMaker response had no numeric level/score/rating field.' });
    } catch (e) {
      return Response.json({ level: riskLevel(body.data), source: 'Local estimate', sageMakerError: (e as Error).message.slice(0, 180) });
    }
  }
  return Response.json({ level: riskLevel(body.data), source: 'Local estimate' });
}
