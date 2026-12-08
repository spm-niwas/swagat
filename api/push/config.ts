interface VercelReq {
  method?: string;
}

interface VercelRes {
  status: (code: number) => VercelRes;
  json: (data: unknown) => void;
}

export default function handler(req: VercelReq, res: VercelRes) {
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  const cleanEnv = (v?: string) => (v || '').trim().replace(/^["']|["']$/g, '').trim();
  const publicKey = cleanEnv(process.env.VAPID_PUBLIC_KEY);
  const privateKey = cleanEnv(process.env.VAPID_PRIVATE_KEY);
  const configured = Boolean(publicKey && privateKey);

  res.status(200).json({
    configured,
    publicKey: configured ? publicKey : '',
  });
}
