import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import {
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

interface InternalRoom extends OmniUserRoomState {
  sockets: Map<string, WebSocket>;
}

const rooms = new Map<string, InternalRoom>();
const customCourses = new Map<string, CourseData>();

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
  for (const ws of room.sockets.values()) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(raw);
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

  // Golf honor/away-first rotation: farthest unfinished player from pin shoots next, or round-robin
  const course = findCourse(room.courseIds[room.currentHoleIndex]);
  unfinished.sort((a, b) => {
    const da = Math.hypot(a.ballPos.x - course.pin.x, a.ballPos.z - course.pin.z);
    const db = Math.hypot(b.ballPos.x - course.pin.x, b.ballPos.z - course.pin.z);
    return db - da;
  });
  room.activePlayerId = unfinished[0].id;
}

async function startServer() {
  const app = express();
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

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws/omniuser' });

  wss.on('connection', (ws) => {
    let joinedRoomCode: string | null = null;
    let joinedPlayerId: string | null = null;

    ws.on('message', (rawData) => {
      try {
        const msg = JSON.parse(rawData.toString()) as Record<string, unknown>;
        const type = String(msg.type || '');

        if (type === 'create_room') {
          const playerName = String(msg.playerName || 'Player').slice(0, 20);
          const courseIds = Array.isArray(msg.courseIds) && msg.courseIds.length > 0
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
            sockets: new Map([[playerId, ws]]),
          };

          rooms.set(code, room);
          joinedRoomCode = code;
          joinedPlayerId = playerId;

          ws.send(
            JSON.stringify({
              type: 'joined',
              playerId,
              room: serializeRoom(room),
            }),
          );
          return;
        }

        if (type === 'join_room') {
          const code = String(msg.code || '').toUpperCase().trim();
          const playerName = String(msg.playerName || 'Golfer').slice(0, 20);
          const room = rooms.get(code);
          if (!room) {
            ws.send(JSON.stringify({ type: 'error', message: `Room ${code} not found.` }));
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
          room.sockets.set(playerId, ws);
          room.chat.push({
            id: `m_${Date.now()}`,
            sender: 'Glof OmniUser',
            color: '#10b981',
            text: `${playerName} joined the OmniUser session.`,
            timestamp: Date.now(),
          });

          joinedRoomCode = code;
          joinedPlayerId = playerId;

          ws.send(
            JSON.stringify({
              type: 'joined',
              playerId,
              room: serializeRoom(room),
            }),
          );
          broadcastRoomState(room);
          return;
        }

        if (!joinedRoomCode || !joinedPlayerId) return;
        const room = rooms.get(joinedRoomCode);
        if (!room) return;

        if (type === 'update_settings' && joinedPlayerId === room.hostId) {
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

        if (type === 'start_round' && joinedPlayerId === room.hostId) {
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
          if (room.status !== 'playing' || room.activePlayerId !== joinedPlayerId) {
            ws.send(JSON.stringify({ type: 'error', message: 'Wait for your OmniUser turn.' }));
            return;
          }
          const player = room.players.find((p) => p.id === joinedPlayerId);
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
          const player = room.players.find((p) => p.id === joinedPlayerId);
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
      } catch {
        // Ignore malformed packets
      }
    });

    ws.on('close', () => {
      if (!joinedRoomCode || !joinedPlayerId) return;
      const room = rooms.get(joinedRoomCode);
      if (!room) return;
      room.sockets.delete(joinedPlayerId);
      const player = room.players.find((p) => p.id === joinedPlayerId);
      if (player) {
        player.connected = false;
      }
      const anyConnected = room.players.some((p) => p.connected);
      if (!anyConnected) {
        rooms.delete(joinedRoomCode);
      } else {
        if (room.hostId === joinedPlayerId) {
          const nextHost = room.players.find((p) => p.connected);
          if (nextHost) room.hostId = nextHost.id;
        }
        if (room.activePlayerId === joinedPlayerId) {
          advanceTurnOrHole(room);
        }
        broadcastRoomState(room);
      }
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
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
