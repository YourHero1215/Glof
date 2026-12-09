import Peer, { type DataConnection } from 'peerjs';
import type {
  CourseData,
  OmniUserPlayer,
  OmniUserRoomState,
  OmniUserShotEvent,
  WeatherPreset,
  WindState,
} from '../types/golf';
import { BUILTIN_COURSES } from './courses';

const PLAYER_COLORS = ['#38bdf8', '#f59e0b', '#f43f5e', '#a855f7', '#10b981', '#ec4899'];
const PEER_PREFIX = 'glof-omni-v1-';
const BROADCAST_CHANNEL_NAME = 'glof_omni_v1';

const PEER_ICE_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

function generateRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 4; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

function getLocalCourses(): CourseData[] {
  try {
    const raw = localStorage.getItem('glof_custom_courses_v1');
    if (raw) {
      const parsed = JSON.parse(raw) as CourseData[];
      if (Array.isArray(parsed)) {
        return [...BUILTIN_COURSES, ...parsed];
      }
    }
  } catch {
    // ignore
  }
  return BUILTIN_COURSES;
}

function findCourse(id: string): CourseData {
  return getLocalCourses().find((c) => c.id === id) ?? BUILTIN_COURSES[0];
}

interface BroadcastEnvelope {
  kind: 'omni_bc_action' | 'omni_bc_event' | 'omni_bc_discover' | 'omni_bc_announce';
  targetCode?: string;
  sessionId?: string;
  playerId?: string;
  payload?: Record<string, unknown>;
}

export class OmniP2PSession {
  private peer: Peer | null = null;
  private hostRoom: OmniUserRoomState | null = null;
  private hostPeerConns = new Map<string, DataConnection>(); // playerId -> DataConnection
  private hostBcSessions = new Map<string, string>(); // bcSessionId -> playerId
  private guestConn: DataConnection | null = null;
  private guestRoomCode: string | null = null;
  private guestUsingBc = false;
  private bc: BroadcastChannel | null = null;
  private sessionId = `p2p_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  private localPlayerId: string | null = null;
  private onMessage: (msg: Record<string, unknown>) => void;
  private closed = false;

  constructor(onMessage: (msg: Record<string, unknown>) => void) {
    this.onMessage = onMessage;
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        this.bc = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
        this.bc.onmessage = (evt) => this.handleBroadcastMessage(evt.data as BroadcastEnvelope);
      } catch {
        this.bc = null;
      }
    }
  }

  private serializeRoom(room: OmniUserRoomState): OmniUserRoomState {
    return {
      ...room,
      chat: room.chat.slice(-40),
    };
  }

  private deliverToPlayer(playerId: string, payload: Record<string, unknown>) {
    if (playerId === this.localPlayerId) {
      this.onMessage(payload);
      return;
    }

    const conn = this.hostPeerConns.get(playerId);
    if (conn && conn.open) {
      try {
        conn.send(payload);
      } catch {
        // ignore send errors
      }
    }

    for (const [bcSess, pid] of this.hostBcSessions.entries()) {
      if (pid === playerId && this.bc && this.hostRoom) {
        const env: BroadcastEnvelope = {
          kind: 'omni_bc_event',
          targetCode: this.hostRoom.code,
          sessionId: bcSess,
          playerId,
          payload,
        };
        this.bc.postMessage(env);
      }
    }
  }

  private broadcastRoom(payload: Record<string, unknown>) {
    if (!this.hostRoom) return;
    this.onMessage(payload);

    for (const conn of this.hostPeerConns.values()) {
      if (conn.open) {
        try {
          conn.send(payload);
        } catch {
          // ignore
        }
      }
    }

    if (this.bc) {
      for (const [bcSess, pid] of this.hostBcSessions.entries()) {
        const env: BroadcastEnvelope = {
          kind: 'omni_bc_event',
          targetCode: this.hostRoom.code,
          sessionId: bcSess,
          playerId: pid,
          payload,
        };
        this.bc.postMessage(env);
      }
    }
  }

  private broadcastRoomState() {
    if (!this.hostRoom) return;
    this.broadcastRoom({ type: 'room_state', room: this.serializeRoom(this.hostRoom) });
  }

  private advanceTurnOrHole(room: OmniUserRoomState) {
    const connectedPlayers = room.players.filter((p) => p.connected);
    if (connectedPlayers.length === 0) return;

    const unfinished = room.players.filter((p) => !p.finishedHole && p.connected);
    if (unfinished.length === 0) {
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

    const course = findCourse(room.courseIds[room.currentHoleIndex]);
    unfinished.sort((a, b) => {
      const da = Math.hypot(a.ballPos.x - course.pin.x, a.ballPos.z - course.pin.z);
      const db = Math.hypot(b.ballPos.x - course.pin.x, b.ballPos.z - course.pin.z);
      return db - da;
    });
    room.activePlayerId = unfinished[0].id;
  }

  private handleHostDisconnect(playerId: string) {
    if (!this.hostRoom) return;
    this.hostPeerConns.delete(playerId);
    for (const [bcSess, pid] of this.hostBcSessions.entries()) {
      if (pid === playerId) this.hostBcSessions.delete(bcSess);
    }

    const player = this.hostRoom.players.find((p) => p.id === playerId);
    if (player) {
      player.connected = false;
    }

    if (this.hostRoom.activePlayerId === playerId) {
      this.advanceTurnOrHole(this.hostRoom);
    }
    this.broadcastRoomState();
  }

  private handleHostAction(
    senderPlayerId: string | null,
    msg: Record<string, unknown>,
    replyChannel?: { type: 'peer'; conn: DataConnection } | { type: 'bc'; bcSessionId: string },
  ) {
    const type = String(msg.type || '');

    if (type === 'join_room' && this.hostRoom) {
      const playerName = String(msg.playerName || 'Golfer').slice(0, 20);
      const firstCourse = findCourse(this.hostRoom.courseIds[this.hostRoom.currentHoleIndex]);
      const playerId = `u_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      const color = PLAYER_COLORS[this.hostRoom.players.length % PLAYER_COLORS.length];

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

      this.hostRoom.players.push(newPlayer);
      if (replyChannel?.type === 'peer') {
        this.hostPeerConns.set(playerId, replyChannel.conn);
        replyChannel.conn.on('close', () => this.handleHostDisconnect(playerId));
      } else if (replyChannel?.type === 'bc') {
        this.hostBcSessions.set(replyChannel.bcSessionId, playerId);
      }

      this.hostRoom.chat.push({
        id: `m_${Date.now()}`,
        sender: 'Glof OmniUser',
        color: '#10b981',
        text: `${playerName} joined the OmniUser session.`,
        timestamp: Date.now(),
      });

      this.deliverToPlayer(playerId, {
        type: 'joined',
        playerId,
        room: this.serializeRoom(this.hostRoom),
      });
      this.broadcastRoomState();
      return;
    }

    if (!this.hostRoom || !senderPlayerId) return;

    if (type === 'leave_room') {
      this.handleHostDisconnect(senderPlayerId);
      return;
    }

    if (type === 'update_settings' && senderPlayerId === this.hostRoom.hostId) {
      if (Array.isArray(msg.courseIds) && msg.courseIds.length > 0) {
        this.hostRoom.courseIds = msg.courseIds as string[];
        const firstCourse = findCourse(this.hostRoom.courseIds[0]);
        this.hostRoom.weather = firstCourse.defaultWeather;
        this.hostRoom.wind = { ...firstCourse.defaultWind };
      }
      if (msg.weather) this.hostRoom.weather = msg.weather as WeatherPreset;
      if (msg.wind) this.hostRoom.wind = msg.wind as WindState;
      this.broadcastRoomState();
      return;
    }

    if (type === 'start_round' && senderPlayerId === this.hostRoom.hostId) {
      this.hostRoom.status = 'playing';
      this.hostRoom.currentHoleIndex = 0;
      const firstCourse = findCourse(this.hostRoom.courseIds[0]);
      this.hostRoom.weather = firstCourse.defaultWeather;
      this.hostRoom.wind = { ...firstCourse.defaultWind };
      for (const p of this.hostRoom.players) {
        p.strokes = 0;
        p.totalScore = 0;
        p.holeScores = {};
        p.finishedHole = false;
        p.ballPos = { x: firstCourse.tee.x, y: 0, z: firstCourse.tee.z };
      }
      this.hostRoom.activePlayerId =
        this.hostRoom.players.find((p) => p.connected)?.id ?? this.hostRoom.hostId;
      this.broadcastRoomState();
      return;
    }

    if (type === 'submit_shot') {
      if (
        this.hostRoom.status !== 'playing' ||
        this.hostRoom.activePlayerId !== senderPlayerId
      ) {
        this.deliverToPlayer(senderPlayerId, {
          type: 'error',
          message: 'Wait for your OmniUser turn.',
        });
        return;
      }
      const player = this.hostRoom.players.find((p) => p.id === senderPlayerId);
      if (!player) return;

      const shot = msg.shot as OmniUserShotEvent;
      player.strokes += 1;
      if (shot.inWater) {
        player.strokes += 1;
      }
      player.ballPos = { ...shot.endPos };
      if (shot.inCup) {
        player.finishedHole = true;
        const courseId = this.hostRoom.courseIds[this.hostRoom.currentHoleIndex];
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

      this.broadcastRoom({ type: 'shot_event', shot: broadcastEvent });
      this.advanceTurnOrHole(this.hostRoom);
      this.broadcastRoomState();
      return;
    }

    if (type === 'chat') {
      const player = this.hostRoom.players.find((p) => p.id === senderPlayerId);
      const text = String(msg.text || '').trim().slice(0, 220);
      if (!player || !text) return;
      this.hostRoom.chat.push({
        id: `c_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        sender: player.name,
        color: player.color,
        text,
        timestamp: Date.now(),
      });
      this.broadcastRoomState();
    }
  }

  private handleBroadcastMessage(env: BroadcastEnvelope) {
    if (!env || typeof env !== 'object') return;

    if (env.kind === 'omni_bc_discover' && this.hostRoom && this.bc) {
      const c = findCourse(this.hostRoom.courseIds[this.hostRoom.currentHoleIndex]);
      this.bc.postMessage({
        kind: 'omni_bc_announce',
        targetCode: this.hostRoom.code,
        payload: {
          code: this.hostRoom.code,
          playerCount: this.hostRoom.players.filter((p) => p.connected).length,
          status: this.hostRoom.status,
          courseName: c.name,
        },
      } satisfies BroadcastEnvelope);
      return;
    }

    if (env.kind === 'omni_bc_action' && this.hostRoom && env.targetCode === this.hostRoom.code) {
      if (!env.sessionId || !env.payload) return;
      const mappedPlayer = this.hostBcSessions.get(env.sessionId) ?? null;
      this.handleHostAction(mappedPlayer, env.payload, {
        type: 'bc',
        bcSessionId: env.sessionId,
      });
      return;
    }

    if (
      env.kind === 'omni_bc_event' &&
      !this.hostRoom &&
      env.sessionId === this.sessionId &&
      env.payload
    ) {
      if (env.payload.type === 'joined' && typeof env.payload.playerId === 'string') {
        this.localPlayerId = env.payload.playerId;
        this.guestUsingBc = true;
      }
      this.onMessage(env.payload);
    }
  }

  private bindIncomingPeerConnection(conn: DataConnection) {
    let boundPlayerId: string | null = null;
    conn.on('data', (raw) => {
      if (!raw || typeof raw !== 'object') return;
      const msg = raw as Record<string, unknown>;
      if (msg.type === 'join_room' && !boundPlayerId) {
        this.handleHostAction(null, msg, { type: 'peer', conn });
        // Resolve boundPlayerId from hostPeerConns
        for (const [pid, c] of this.hostPeerConns.entries()) {
          if (c === conn) {
            boundPlayerId = pid;
            break;
          }
        }
      } else if (boundPlayerId) {
        this.handleHostAction(boundPlayerId, msg);
      }
    });

    conn.on('close', () => {
      if (boundPlayerId) {
        this.handleHostDisconnect(boundPlayerId);
      }
    });
  }

  private openPeerWithCode(code: string, attempt = 0): Promise<{ peer: Peer | null; finalCode: string }> {
    return new Promise((resolve) => {
      let settled = false;
      let peer: Peer;
      try {
        peer = new Peer(`${PEER_PREFIX}${code}`, { config: PEER_ICE_CONFIG });
      } catch {
        resolve({ peer: null, finalCode: code });
        return;
      }

      const timer = window.setTimeout(() => {
        if (settled) return;
        settled = true;
        // Keep peer instance around in case it connects slightly later, or proceed with BC
        resolve({ peer, finalCode: code });
      }, 2800);

      peer.on('open', () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        resolve({ peer, finalCode: code });
      });

      peer.on('error', (err: { type?: string }) => {
        if (settled) return;
        if (err?.type === 'unavailable-id' && attempt < 3) {
          settled = true;
          window.clearTimeout(timer);
          try {
            peer.destroy();
          } catch {
            // ignore
          }
          resolve(this.openPeerWithCode(generateRoomCode(), attempt + 1));
          return;
        }
        settled = true;
        window.clearTimeout(timer);
        try {
          peer.destroy();
        } catch {
          // ignore
        }
        resolve({ peer: null, finalCode: code });
      });
    });
  }

  public async send(msg: Record<string, unknown>): Promise<void> {
    if (this.closed) return;
    const type = String(msg.type || '');

    if (type === 'create_room') {
      const initialCode = generateRoomCode();
      const { peer, finalCode } = await this.openPeerWithCode(initialCode);
      if (this.closed) {
        peer?.destroy();
        return;
      }

      this.peer = peer;
      if (this.peer) {
        this.peer.on('connection', (conn) => this.bindIncomingPeerConnection(conn));
      }

      const playerName = String(msg.playerName || 'Player').slice(0, 20);
      const courseIds =
        Array.isArray(msg.courseIds) && msg.courseIds.length > 0
          ? (msg.courseIds as string[])
          : BUILTIN_COURSES.map((c) => c.id);
      const firstCourse = findCourse(courseIds[0]);
      const playerId = `u_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      this.localPlayerId = playerId;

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

      this.hostRoom = {
        code: finalCode,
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
            text: `${playerName} opened OmniUser Room ${finalCode}.`,
            timestamp: Date.now(),
          },
        ],
      };

      this.onMessage({
        type: 'joined',
        playerId,
        room: this.serializeRoom(this.hostRoom),
      });
      return;
    }

    if (type === 'join_room') {
      const code = String(msg.code || '').toUpperCase().trim();
      const playerName = String(msg.playerName || 'Golfer').slice(0, 20);
      this.guestRoomCode = code;
      this.guestUsingBc = false;

      // Try same-browser BroadcastChannel instantaneously first
      if (this.bc) {
        this.bc.postMessage({
          kind: 'omni_bc_action',
          targetCode: code,
          sessionId: this.sessionId,
          payload: { type: 'join_room', code, playerName },
        } satisfies BroadcastEnvelope);
      }

      // Simultaneously dial remote host via WebRTC PeerJS
      await this.connectGuestPeer(code, playerName);
      return;
    }

    if (this.hostRoom && this.localPlayerId) {
      this.handleHostAction(this.localPlayerId, msg);
      return;
    }

    if (this.guestUsingBc && this.bc && this.guestRoomCode) {
      this.bc.postMessage({
        kind: 'omni_bc_action',
        targetCode: this.guestRoomCode,
        sessionId: this.sessionId,
        payload: msg,
      } satisfies BroadcastEnvelope);
      return;
    }

    if (this.guestConn && this.guestConn.open) {
      this.guestConn.send(msg);
    }
  }

  private connectGuestPeer(code: string, playerName: string): Promise<void> {
    return new Promise((resolve) => {
      let settled = false;
      let peer: Peer;

      const finish = () => {
        if (settled) return;
        settled = true;
        resolve();
      };

      // Give BroadcastChannel 300ms head-start before failing if P2P unavailable
      const overallTimeout = window.setTimeout(() => {
        if (this.guestUsingBc || (this.guestConn && this.guestConn.open)) {
          finish();
          return;
        }
        this.onMessage({
          type: 'error',
          message: `Room ${code} not found or host is offline.`,
        });
        finish();
      }, 7500);

      try {
        peer = new Peer({ config: PEER_ICE_CONFIG });
      } catch {
        window.clearTimeout(overallTimeout);
        window.setTimeout(() => {
          if (!this.guestUsingBc) {
            this.onMessage({
              type: 'error',
              message: `Room ${code} not found or host is offline.`,
            });
          }
          finish();
        }, 450);
        return;
      }

      this.peer = peer;

      peer.on('open', () => {
        if (this.closed || this.guestUsingBc) {
          window.clearTimeout(overallTimeout);
          finish();
          return;
        }
        const conn = peer.connect(`${PEER_PREFIX}${code}`, { reliable: true });
        this.guestConn = conn;

        conn.on('open', () => {
          if (this.guestUsingBc) {
            conn.close();
            window.clearTimeout(overallTimeout);
            finish();
            return;
          }
          conn.send({ type: 'join_room', code, playerName });
        });

        conn.on('data', (raw) => {
          if (!raw || typeof raw !== 'object') return;
          const payload = raw as Record<string, unknown>;
          if (payload.type === 'joined') {
            window.clearTimeout(overallTimeout);
            if (typeof payload.playerId === 'string') {
              this.localPlayerId = payload.playerId;
            }
            finish();
          }
          this.onMessage(payload);
        });

        conn.on('error', () => {
          if (!this.guestUsingBc) {
            window.clearTimeout(overallTimeout);
            this.onMessage({
              type: 'error',
              message: `Room ${code} not found or host is offline.`,
            });
            finish();
          }
        });
      });

      peer.on('error', () => {
        if (!this.guestUsingBc) {
          window.clearTimeout(overallTimeout);
          this.onMessage({
            type: 'error',
            message: `Room ${code} not found or host is offline.`,
          });
          finish();
        }
      });
    });
  }

  public close() {
    this.closed = true;
    if (this.guestConn && this.guestConn.open) {
      try {
        this.guestConn.send({ type: 'leave_room' });
        this.guestConn.close();
      } catch {
        // ignore
      }
    }
    if (this.guestUsingBc && this.bc && this.guestRoomCode) {
      try {
        this.bc.postMessage({
          kind: 'omni_bc_action',
          targetCode: this.guestRoomCode,
          sessionId: this.sessionId,
          payload: { type: 'leave_room' },
        } satisfies BroadcastEnvelope);
      } catch {
        // ignore
      }
    }
    for (const conn of this.hostPeerConns.values()) {
      try {
        conn.close();
      } catch {
        // ignore
      }
    }
    this.hostPeerConns.clear();
    this.hostBcSessions.clear();
    this.hostRoom = null;
    this.guestConn = null;
    try {
      this.peer?.destroy();
    } catch {
      // ignore
    }
    this.peer = null;
    try {
      this.bc?.close();
    } catch {
      // ignore
    }
    this.bc = null;
  }
}

export function discoverLocalOmniRooms(): Promise<
  Array<{ code: string; playerCount: number; status: string; courseName: string }>
> {
  return new Promise((resolve) => {
    if (typeof BroadcastChannel === 'undefined') {
      resolve([]);
      return;
    }
    const found = new Map<
      string,
      { code: string; playerCount: number; status: string; courseName: string }
    >();
    let bc: BroadcastChannel;
    try {
      bc = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
    } catch {
      resolve([]);
      return;
    }
    bc.onmessage = (evt) => {
      const env = evt.data as BroadcastEnvelope;
      if (env?.kind === 'omni_bc_announce' && env.payload) {
        const p = env.payload as {
          code: string;
          playerCount: number;
          status: string;
          courseName: string;
        };
        if (p.code) found.set(p.code, p);
      }
    };
    bc.postMessage({ kind: 'omni_bc_discover' } satisfies BroadcastEnvelope);
    window.setTimeout(() => {
      try {
        bc.close();
      } catch {
        // ignore
      }
      resolve(Array.from(found.values()));
    }, 160);
  });
}
