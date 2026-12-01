import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { Warden } from '../models/Warden.js';
import { AuthenticatedRequest, requireWarden, signWardenToken } from '../middleware/auth.js';

export const authRouter = Router();

export async function ensureDefaultWarden() {
  const count = await Warden.countDocuments({});
  if (count === 0) {
    const passwordHash = await bcrypt.hash('warden123', 10);
    await Warden.create({
      username: 'warden',
      name: 'Head Warden',
      passwordHash,
      role: 'warden',
    });
  }
}

authRouter.post('/login', async (req, res) => {
  await ensureDefaultWarden();

  const username = String(req.body?.username ?? '').trim().toLowerCase();
  const password = String(req.body?.password ?? '');

  if (!username || !password) {
    res.status(400).json({ error: 'Enter your username and password.' });
    return;
  }

  const warden = await Warden.findOne({ username });
  if (!warden) {
    res.status(401).json({ error: 'Wrong username or password. Try again.' });
    return;
  }

  const valid = await bcrypt.compare(password, warden.passwordHash);
  if (!valid) {
    res.status(401).json({ error: 'Wrong username or password. Try again.' });
    return;
  }

  const payload = {
    id: warden._id.toString(),
    username: warden.username,
    name: warden.name,
    role: warden.role,
  };
  const token = signWardenToken(payload);

  res.json({ token, warden: payload });
});

authRouter.post('/register', async (req, res) => {
  const username = String(req.body?.username ?? '').trim().toLowerCase();
  const name = String(req.body?.name ?? '').trim();
  const password = String(req.body?.password ?? '');

  if (!name) {
    res.status(400).json({ error: 'Enter the warden name.' });
    return;
  }
  if (!username || username.length < 3) {
    res.status(400).json({ error: 'Username must be at least 3 characters.' });
    return;
  }
  if (!password || password.length < 4) {
    res.status(400).json({ error: 'Password must be at least 4 characters.' });
    return;
  }

  const existing = await Warden.findOne({ username });
  if (existing) {
    res.status(409).json({ error: 'This username is already taken. Pick another.' });
    return;
  }

  const passwordHash = await bcrypt.hash(password, 10);
  const warden = await Warden.create({
    username,
    name,
    passwordHash,
    role: 'warden',
  });

  const payload = {
    id: warden._id.toString(),
    username: warden.username,
    name: warden.name,
    role: warden.role,
  };
  const token = signWardenToken(payload);
  res.status(201).json({ token, warden: payload });
});

authRouter.get('/me', requireWarden, (req: AuthenticatedRequest, res) => {
  res.json({ warden: req.warden });
});
