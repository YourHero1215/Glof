import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import type {
  CourseData,
  OmniUserPlayer,
  OmniUserRoomState,
  OmniUserShotEvent,
  WeatherPreset,
  WindState,
} from './src/types/golf.ts';
import { BUILTIN_COURSES } from './src/engine/courses.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PLAYER_COLORS = ['#38bdf8', '#f59e0b', '#f43f5e', '#a855f7', '#10b981', '#ec4899'];

interface ClientConnection {
  id: string;
  send: (payload: Record<string, unknown>) => void;
  joinedRoomCode: string | null;
  joinedPlayerId: string | null;
}

interface InternalRoom extends OmniUserRoomState {
  clients: Map<string, (rawJson: string) => void>;
}

interface HttpSession {
  sessionId: string;
  conn: ClientConnection;
  queue: Array<{ seq: number; data: Record<string, unknown> }>;
  nextSeq: number;
  sseRes: express.Response | null;
  lastSeen: number;
}

const rooms = new Map<string, InternalRoom>();
const customCourses = new Map<string, CourseData>();
const httpSessions = new Map<string, HttpSession>();

function getAllCourses(): CourseData[] {
  return [...BUILTIN_COURSES, ...Array.from(customCourses.values())];
}

function findCourse(id: string): CourseData {
  return getAllCourses().find((c) => c.id === id) ?? BUILTIN_COURSES[0];
}

function generateRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 4; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return rooms.has(code) ? generateRoomCode() : code;
}

function serializeRoom(room: InternalRoom): OmniUserRoomState {
  return {
    code: room.code,
    hostId: room.hostId,
    courseIds: room.courseIds,
    currentHoleIndex: room.currentHoleIndex,
    activePlayerId: room.activePlayerId,
    weather: room.weather,
    wind: room.wind,
    players: room.players,
    status: room.status,
    chat: room.chat.slice(-40),
  };
}

function broadcastRoom(room: InternalRoom, payload: Record<string, unknown>) {
  const raw = JSON.stringify(payload);
  for (const sendRaw of room.clients.values()) {
    try {
      sendRaw(raw);
    } catch {
      // Ignore individual client send errors
    }
  }
}

function broadcastRoomState(room: InternalRoom) {
  broadcastRoom(room, { type: 'room_state', room: serializeRoom(room) });
}

function advanceTurnOrHole(room: InternalRoom) {
  const connectedPlayers = room.players.filter((p) => p.connected);
  if (connectedPlayers.length === 0) return;

  const unfinished = room.players.filter((p) => !p.finishedHole && p.connected);
  if (unfinished.length === 0) {
    // Everyone finished current hole
    if (room.currentHoleIndex + 1 < room.courseIds.length) {
      room.currentHoleIndex += 1;
      const nextCourse = findCourse(room.courseIds[room.currentHoleIndex]);
      room.weather = nextCourse.defaultWeather;
      room.wind = { ...nextCourse.defaultWind };
      for (const p of room.players) {
        p.strokes = 0;
        p.finishedHole = false;
        p.ballPos = { x: nextCourse.tee.x, y: 0, z: nextCourse.tee.z };
      }
      room.activePlayerId = connectedPlayers[0].id;
    } else {
      room.status = 'finished';
    }
    return;
  }

  // Golf honor/away-first rotation: farthest unfinished player from pin shoots next
  const course = findCourse(room.courseIds[room.currentHoleIndex]);
  unfinished.sort((a, b) => {
    const da = Math.hypot(a.ballPos.x - course.pin.x, a.ballPos.z - course.pin.z);
    const db = Math.hypot(b.ballPos.x - course.pin.x, b.ballPos.z - course.pin.z);
    return db - da;
  });
  room.activePlayerId = unfinished[0].id;
}

function handleClientDisconnect(conn: ClientConnection) {
  if (!conn.joinedRoomCode || !conn.joinedPlayerId) return;
  const roomCode = conn.joinedRoomCode;
  const playerId = conn.joinedPlayerId;
  conn.joinedRoomCode = null;
  conn.joinedPlayerId = null;

  const room = rooms.get(roomCode);
  if (!room) return;

  room.clients.delete(playerId);
  const player = room.players.find((p) => p.id === playerId);
  if (player) {
    player.connected = false;
  }

  const anyConnected = room.players.some((p) => p.connected);
  if (!anyConnected) {
    rooms.delete(roomCode);
  } else {
    if (room.hostId === playerId) {
      const nextHost = room.players.find((p) => p.connected);
      if (nextHost) room.hostId = nextHost.id;
    }
    if (room.activePlayerId === playerId) {
      advanceTurnOrHole(room);
    }
    broadcastRoomState(room);
  }
}

function handleClientMessage(conn: ClientConnection, msg: Record<string, unknown>) {
  const type = String(msg.type || '');

  if (type === 'leave_room') {
    handleClientDisconnect(conn);
    return;
  }

  if (type === 'create_room') {
    if (conn.joinedRoomCode) {
      handleClientDisconnect(conn);
    }

    const playerName = String(msg.playerName || 'Player').slice(0, 20);
    const courseIds =
      Array.isArray(msg.courseIds) && msg.courseIds.length > 0
        ? (msg.courseIds as string[])
        : BUILTIN_COURSES.map((c) => c.id);
    const firstCourse = findCourse(courseIds[0]);
    const code = generateRoomCode();
    const playerId = `u_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

    const hostPlayer: OmniUserPlayer = {
      id: playerId,
      name: playerName,
      color: PLAYER_COLORS[0],
      strokes: 0,
      totalScore: 0,
      holeScores: {},
      ballPos: { x: firstCourse.tee.x, y: 0, z: firstCourse.tee.z },
      finishedHole: false,
      connected: true,
    };

    const room: InternalRoom = {
      code,
      hostId: playerId,
      courseIds,
      currentHoleIndex: 0,
      activePlayerId: playerId,
      weather: firstCourse.defaultWeather,
      wind: { ...firstCourse.defaultWind },
      players: [hostPlayer],
      status: 'lobby',
      chat: [
        {
          id: `m_${Date.now()}`,
          sender: 'Glof OmniUser',
          color: '#10b981',
          text: `${playerName} opened OmniUser Room ${code}.`,
          timestamp: Date.now(),
        },
      ],
      clients: new Map([
        [
          playerId,
          (rawJson: string) => {
            try {
              conn.send(JSON.parse(rawJson));
            } catch {
              // ignore
            }
          },
        ],
      ]),
    };

    rooms.set(code, room);
    conn.joinedRoomCode = code;
    conn.joinedPlayerId = playerId;

    conn.send({
      type: 'joined',
      playerId,
      room: serializeRoom(room),
    });
    return;
  }

  if (type === 'join_room') {
    if (conn.joinedRoomCode) {
      handleClientDisconnect(conn);
    }

    const code = String(msg.code || '').toUpperCase().trim();
    const playerName = String(msg.playerName || 'Golfer').slice(0, 20);
    const room = rooms.get(code);
    if (!room) {
      conn.send({ type: 'error', message: `Room ${code} not found.` });
      return;
    }

    const firstCourse = findCourse(room.courseIds[room.currentHoleIndex]);
    const playerId = `u_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const color = PLAYER_COLORS[room.players.length % PLAYER_COLORS.length];

    const newPlayer: OmniUserPlayer = {
      id: playerId,
      name: playerName,
      color,
      strokes: 0,
      totalScore: 0,
      holeScores: {},
      ballPos: { x: firstCourse.tee.x, y: 0, z: firstCourse.tee.z },
      finishedHole: false,
      connected: true,
    };

    room.players.push(newPlayer);
    room.clients.set(playerId, (rawJson: string) => {
      try {
        conn.send(JSON.parse(rawJson));
      } catch {
        // ignore
      }
    });
    room.chat.push({
      id: `m_${Date.now()}`,
      sender: 'Glof OmniUser',
      color: '#10b981',
      text: `${playerName} joined the OmniUser session.`,
      timestamp: Date.now(),
    });

    conn.joinedRoomCode = code;
    conn.joinedPlayerId = playerId;

    conn.send({
      type: 'joined',
      playerId,
      room: serializeRoom(room),
    });
    broadcastRoomState(room);
    return;
  }

  if (!conn.joinedRoomCode || !conn.joinedPlayerId) return;
  const room = rooms.get(conn.joinedRoomCode);
  if (!room) return;

  if (type === 'update_settings' && conn.joinedPlayerId === room.hostId) {
    if (Array.isArray(msg.courseIds) && msg.courseIds.length > 0) {
      room.courseIds = msg.courseIds as string[];
      const firstCourse = findCourse(room.courseIds[0]);
      room.weather = firstCourse.defaultWeather;
      room.wind = { ...firstCourse.defaultWind };
    }
    if (msg.weather) room.weather = msg.weather as WeatherPreset;
    if (msg.wind) room.wind = msg.wind as WindState;
    broadcastRoomState(room);
    return;
  }

  if (type === 'start_round' && conn.joinedPlayerId === room.hostId) {
    room.status = 'playing';
    room.currentHoleIndex = 0;
    const firstCourse = findCourse(room.courseIds[0]);
    room.weather = firstCourse.defaultWeather;
    room.wind = { ...firstCourse.defaultWind };
    for (const p of room.players) {
      p.strokes = 0;
      p.totalScore = 0;
      p.holeScores = {};
      p.finishedHole = false;
      p.ballPos = { x: firstCourse.tee.x, y: 0, z: firstCourse.tee.z };
    }
    room.activePlayerId = room.players.find((p) => p.connected)?.id ?? room.hostId;
    broadcastRoomState(room);
    return;
  }

  if (type === 'submit_shot') {
    if (room.status !== 'playing' || room.activePlayerId !== conn.joinedPlayerId) {
      conn.send({ type: 'error', message: 'Wait for your OmniUser turn.' });
      return;
    }
    const player = room.players.find((p) => p.id === conn.joinedPlayerId);
    if (!player) return;

    const shot = msg.shot as OmniUserShotEvent;
    player.strokes += 1;
    if (shot.inWater) {
      player.strokes += 1; // 1 penalty stroke
    }
    player.ballPos = { ...shot.endPos };
    if (shot.inCup) {
      player.finishedHole = true;
      const courseId = room.courseIds[room.currentHoleIndex];
      player.holeScores[courseId] = player.strokes;
      player.totalScore += player.strokes;
    }

    const broadcastEvent: OmniUserShotEvent = {
      ...shot,
      playerId: player.id,
      playerName: player.name,
      playerColor: player.color,
      strokesAfter: player.strokes,
    };

    broadcastRoom(room, { type: 'shot_event', shot: broadcastEvent });
    advanceTurnOrHole(room);
    broadcastRoomState(room);
    return;
  }

  if (type === 'chat') {
    const player = room.players.find((p) => p.id === conn.joinedPlayerId);
    const text = String(msg.text || '').trim().slice(0, 220);
    if (!player || !text) return;
    room.chat.push({
      id: `c_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
      sender: player.name,
      color: player.color,
      text,
      timestamp: Date.now(),
    });
    broadcastRoomState(room);
  }
}

function getOrCreateHttpSession(sessionId: string): HttpSession {
  let session = httpSessions.get(sessionId);
  if (session) {
    session.lastSeen = Date.now();
    return session;
  }

  const created: HttpSession = {
    sessionId,
    queue: [],
    nextSeq: 1,
    sseRes: null,
    lastSeen: Date.now(),
    conn: {
      id: sessionId,
      joinedRoomCode: null,
      joinedPlayerId: null,
      send: (payload: Record<string, unknown>) => {
        const seq = created.nextSeq++;
        const item = { seq, data: payload };
        created.queue.push(item);
        if (created.queue.length > 120) {
          created.queue.splice(0, created.queue.length - 120);
        }
        if (created.sseRes && !created.sseRes.writableEnded) {
          try {
            created.sseRes.write(`id: ${seq}\ndata: ${JSON.stringify(item)}\n\n`);
          } catch {
            created.sseRes = null;
          }
        }
      },
    },
  };

  httpSessions.set(sessionId, created);
  return created;
}

async function startServer() {
  const app = express();
  app.set('trust proxy', true);
  app.use(express.json({ limit: '4mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, rooms: rooms.size });
  });

  app.get('/api/rooms', (_req, res) => {
    const list = Array.from(rooms.values()).map((r) => ({
      code: r.code,
      playerCount: r.players.filter((p) => p.connected).length,
      status: r.status,
      courseName: findCourse(r.courseIds[r.currentHoleIndex] ?? r.courseIds[0]).name,
    }));
    res.json(list);
  });

  app.get('/api/courses', (_req, res) => {
    res.json(Array.from(customCourses.values()));
  });

  app.post('/api/courses', (req, res) => {
    const course = req.body as CourseData;
    if (!course || !course.id || !course.name || !Array.isArray(course.heights)) {
      res.status(400).json({ error: 'Invalid course payload' });
      return;
    }
    const saved: CourseData = { ...course, isCustom: true };
    customCourses.set(saved.id, saved);
    res.json({ ok: true, course: saved });
  });

  app.delete('/api/courses/:id', (req, res) => {
    customCourses.delete(req.params.id);
    res.json({ ok: true });
  });

  // HTTP + SSE + Poll fallback endpoints for OmniUser Mode (works across all proxies/environments)
  app.get('/api/omniuser/events', (req, res) => {
    const sessionId = String(req.query.sessionId || '').trim();
    if (!sessionId) {
      res.status(400).json({ error: 'Missing sessionId' });
      return;
    }
    const afterSeq = Number(req.query.afterSeq || 0);
    const session = getOrCreateHttpSession(sessionId);

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    session.sseRes = res;
    res.write(': connected\n\n');

    for (const item of session.queue) {
      if (item.seq > afterSeq) {
        res.write(`id: ${item.seq}\ndata: ${JSON.stringify(item)}\n\n`);
      }
    }

    const pingTimer = setInterval(() => {
      if (res.writableEnded) {
        clearInterval(pingTimer);
        return;
      }
      session.lastSeen = Date.now();
      res.write(': ping\n\n');
    }, 12000);

    req.on('close', () => {
      clearInterval(pingTimer);
      if (session.sseRes === res) {
        session.sseRes = null;
      }
    });
  });

  app.get('/api/omniuser/poll', (req, res) => {
    const sessionId = String(req.query.sessionId || '').trim();
    if (!sessionId) {
      res.status(400).json({ error: 'Missing sessionId' });
      return;
    }
    const afterSeq = Number(req.query.afterSeq || 0);
    const session = getOrCreateHttpSession(sessionId);
    const events = session.queue.filter((item) => item.seq > afterSeq);
    res.json({ ok: true, events });
  });

  app.post('/api/omniuser/action', (req, res) => {
    const body = (req.body || {}) as { sessionId?: string; message?: Record<string, unknown> };
    const sessionId = String(body.sessionId || '').trim();
    const message = body.message;
    if (!sessionId || !message || typeof message !== 'object') {
      res.status(400).json({ error: 'Invalid OmniUser action payload' });
      return;
    }

    const session = getOrCreateHttpSession(sessionId);
    const beforeSeq = session.nextSeq;
    handleClientMessage(session.conn, message);
    const events = session.queue.filter((item) => item.seq >= beforeSeq);
    res.json({ ok: true, events });
  });

  app.post('/api/omniuser/leave', (req, res) => {
    const body = (req.body || {}) as { sessionId?: string };
    const sessionId = String(body.sessionId || '').trim();
    if (sessionId) {
      const session = httpSessions.get(sessionId);
      if (session) {
        handleClientDisconnect(session.conn);
        session.sseRes?.end();
        httpSessions.delete(sessionId);
      }
    }
    res.json({ ok: true });
  });

  // Periodic cleanup for inactive HTTP OmniUser sessions
  setInterval(() => {
    const now = Date.now();
    for (const [sid, session] of httpSessions.entries()) {
      const hasOpenSse = Boolean(session.sseRes && !session.sseRes.writableEnded);
      if (!hasOpenSse && now - session.lastSeen > 35000) {
        handleClientDisconnect(session.conn);
        httpSessions.delete(sid);
      }
    }
  }, 10000);

  const server = http.createServer(app);
  const wss = new WebSocketServer({
    server,
    path: '/ws/omniuser',
    perMessageDeflate: false,
  });

  wss.on('error', (err) => {
    console.warn('OmniUser WebSocketServer warning:', err.message);
  });

  interface AliveWebSocket extends WebSocket {
    isAlive?: boolean;
  }

  wss.on('connection', (ws: AliveWebSocket) => {
    ws.isAlive = true;
    ws.on('pong', () => {
      ws.isAlive = true;
    });

    const conn: ClientConnection = {
      id: `ws_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      joinedRoomCode: null,
      joinedPlayerId: null,
      send: (payload: Record<string, unknown>) => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify(payload));
        }
      },
    };

    ws.on('message', (rawData) => {
      try {
        const msg = JSON.parse(rawData.toString()) as Record<string, unknown>;
        handleClientMessage(conn, msg);
      } catch {
        // Ignore malformed packets
      }
    });

    ws.on('close', () => {
      handleClientDisconnect(conn);
    });

    ws.on('error', () => {
      handleClientDisconnect(conn);
    });
  });

  const wsPingInterval = setInterval(() => {
    for (const client of wss.clients) {
      const aliveClient = client as AliveWebSocket;
      if (aliveClient.isAlive === false) {
        aliveClient.terminate();
        continue;
      }
      aliveClient.isAlive = false;
      aliveClient.ping();
    }
  }, 20000);

  wss.on('close', () => {
    clearInterval(wsPingInterval);
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR === 'true' ? false : undefined,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const port = Number(process.env.PORT || 3000);
  server.listen(port, '0.0.0.0', () => {
    console.log(`Glof simulator server listening on http://0.0.0.0:${port}`);
  });
}

startServer();
