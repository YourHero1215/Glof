import React, { useEffect, useState } from 'react';
import { Send, Users, X } from 'lucide-react';
import { CourseData, OmniUserRoomState } from '../types/golf';
import { discoverLocalOmniRooms } from '../engine/omniP2P';

interface PublicRoomSummary {
  code: string;
  playerCount: number;
  status: string;
  courseName: string;
}

interface OmniUserModalProps {
  isOpen: boolean;
  onClose: () => void;
  room: OmniUserRoomState | null;
  localPlayerId?: string;
  allCourses: CourseData[];
  onCreateRoom: (playerName: string, courseIds: string[]) => void;
  onJoinRoom: (code: string, playerName: string) => void;
  onUpdateCourses: (courseIds: string[]) => void;
  onStartRound: () => void;
  onSendChat: (text: string) => void;
  onLeaveRoom: () => void;
  errorMsg?: string | null;
  isConnecting?: boolean;
}

export const OmniUserModal: React.FC<OmniUserModalProps> = ({
  isOpen,
  onClose,
  room,
  localPlayerId,
  allCourses,
  onCreateRoom,
  onJoinRoom,
  onUpdateCourses,
  onStartRound,
  onSendChat,
  onLeaveRoom,
  errorMsg,
  isConnecting = false,
}) => {
  const [playerName, setPlayerName] = useState('Golfer');
  const [joinCode, setJoinCode] = useState('');
  const [selectedCourseIds, setSelectedCourseIds] = useState<string[]>(() =>
    allCourses.slice(0, 3).map((c) => c.id),
  );
  const [chatText, setChatText] = useState('');
  const [publicRooms, setPublicRooms] = useState<PublicRoomSummary[]>([]);

  useEffect(() => {
    if (!isOpen || room) return;
    let cancelled = false;
    const loadRooms = async () => {
      const merged = new Map<string, PublicRoomSummary>();
      try {
        const res = await fetch('/api/rooms', { cache: 'no-store' });
        const ct = res.headers.get('content-type') || '';
        if (res.ok && ct.includes('application/json')) {
          const data = (await res.json()) as PublicRoomSummary[];
          if (Array.isArray(data)) {
            data.forEach((r) => merged.set(r.code, r));
          }
        }
      } catch {
        // ignore when static
      }
      try {
        const localRooms = await discoverLocalOmniRooms();
        localRooms.forEach((r) => {
          if (!merged.has(r.code)) merged.set(r.code, r);
        });
      } catch {
        // ignore
      }
      if (!cancelled) {
        setPublicRooms(Array.from(merged.values()));
      }
    };
    loadRooms();
    const timer = window.setInterval(loadRooms, 4000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [isOpen, room]);

  if (!isOpen) return null;

  const isHost = room?.hostId === localPlayerId;

  const toggleCourseInSelection = (id: string) => {
    const next = selectedCourseIds.includes(id)
      ? selectedCourseIds.filter((c) => c !== id)
      : [...selectedCourseIds, id];
    if (next.length === 0) return;
    setSelectedCourseIds(next);
    if (room && isHost) {
      onUpdateCourses(next);
    }
  };

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/70 p-4">
      <div className="w-full max-w-2xl rounded-2xl border border-white/15 bg-slate-950 p-6 shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/10 pb-4">
          <div className="flex items-center gap-2.5">
            <Users className="h-5 w-5 text-sky-400" />
            <div>
              <h2 className="font-display text-lg font-bold text-white">
                OmniUser Mode
              </h2>
              <p className="text-xs text-slate-400">
                Real-time turn-by-turn golf rounds across any built-in or custom course
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {errorMsg && (
          <div className="mt-3 rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-2 text-xs text-rose-200">
            {errorMsg}
          </div>
        )}

        {!room ? (
          <div className="mt-5 space-y-5">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Your Golfer Name
              </label>
              <input
                type="text"
                maxLength={20}
                value={playerName}
                onChange={(e) => setPlayerName(e.target.value)}
                className="w-full rounded-xl border border-white/15 bg-slate-900 px-3.5 py-2.5 text-sm text-white outline-none focus:border-sky-400"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {/* Create OmniUser Room */}
              <div className="rounded-xl border border-white/10 bg-white/5 p-4 flex flex-col justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-white">Host New OmniUser Room</h3>
                  <p className="mt-1 text-xs text-slate-400">
                    Select holes & invite friends with your 4-character room code.
                  </p>
                  <div className="mt-3 flex flex-col gap-1 max-h-36 overflow-y-auto">
                    {allCourses.map((c) => {
                      const checked = selectedCourseIds.includes(c.id);
                      return (
                        <label
                          key={c.id}
                          className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer py-0.5"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleCourseInSelection(c.id)}
                          />
                          <span className="truncate">
                            {c.name} (Par {c.par})
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>
                <button
                  onClick={() =>
                    onCreateRoom(playerName.trim() || 'Player', selectedCourseIds)
                  }
                  disabled={isConnecting}
                  className="w-full rounded-xl bg-emerald-500 py-2.5 text-xs font-bold text-slate-950 hover:bg-emerald-400 disabled:opacity-50 transition-colors cursor-pointer"
                >
                  {isConnecting ? 'Connecting to OmniUser...' : 'Create OmniUser Room'}
                </button>
              </div>

              {/* Join OmniUser Room */}
              <div className="rounded-xl border border-white/10 bg-white/5 p-4 flex flex-col justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-white">Join OmniUser Room</h3>
                  <p className="mt-1 text-xs text-slate-400">
                    Enter a 4-character OmniUser Room Code or pick an active session.
                  </p>
                  <input
                    type="text"
                    maxLength={6}
                    value={joinCode}
                    onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                    placeholder="ROOM CODE (e.g. A7K2)"
                    className="mt-3 w-full rounded-xl border border-white/15 bg-slate-900 px-3 py-2 text-sm font-mono-tabular uppercase tracking-widest text-white outline-none focus:border-sky-400"
                  />

                  {publicRooms.length > 0 && (
                    <div className="mt-3 space-y-1 max-h-24 overflow-y-auto">
                      <div className="text-[11px] text-slate-400">Active Rooms</div>
                      {publicRooms.map((r) => (
                        <button
                          key={r.code}
                          disabled={isConnecting}
                          onClick={() =>
                            onJoinRoom(r.code, playerName.trim() || 'Golfer')
                          }
                          className="flex w-full items-center justify-between rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                        >
                          <span className="font-mono-tabular font-semibold text-sky-400">
                            {r.code}
                          </span>
                          <span className="truncate mx-2 text-slate-400">{r.courseName}</span>
                          <span>{r.playerCount} online</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <button
                  onClick={() =>
                    joinCode.trim() &&
                    onJoinRoom(joinCode.trim(), playerName.trim() || 'Golfer')
                  }
                  disabled={!joinCode.trim() || isConnecting}
                  className="w-full rounded-xl bg-sky-500 py-2.5 text-xs font-bold text-slate-950 hover:bg-sky-400 disabled:opacity-40 transition-colors cursor-pointer"
                >
                  {isConnecting ? 'Connecting...' : 'Join Room'}
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="mt-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/5 px-4 py-3">
              <div>
                <div className="text-xs text-slate-400">OmniUser Room Code</div>
                <div className="font-mono-tabular text-2xl font-bold tracking-widest text-sky-400">
                  {room.code}
                </div>
              </div>
              <div className="text-right text-xs text-slate-300">
                <div>
                  Hole {room.currentHoleIndex + 1} of {room.courseIds.length} ·{' '}
                  {room.status === 'lobby'
                    ? 'Waiting in Lobby'
                    : room.status === 'playing'
                      ? 'Round Active'
                      : 'Round Complete'}
                </div>
                <div className="mt-1 flex items-center justify-end gap-2">
                  {isHost && room.status !== 'playing' && (
                    <button
                      onClick={() => {
                        onStartRound();
                        onClose();
                      }}
                      className="rounded-lg bg-emerald-500 px-3.5 py-1.5 text-xs font-bold text-slate-950 hover:bg-emerald-400 cursor-pointer"
                    >
                      {room.status === 'finished' ? 'Play Again' : 'Start OmniUser Round'}
                    </button>
                  )}
                  <button
                    onClick={onLeaveRoom}
                    className="rounded-lg bg-rose-500/20 px-3 py-1.5 text-xs font-medium text-rose-300 hover:bg-rose-500/30 cursor-pointer"
                  >
                    Leave Room
                  </button>
                </div>
              </div>
            </div>

            {/* Player Roster & Live Scores */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="rounded-xl border border-white/10 bg-white/5 p-3">
                <div className="text-xs font-semibold text-slate-300 mb-2">
                  OmniUser Players ({room.players.length})
                </div>
                <div className="space-y-1.5 max-h-48 overflow-y-auto">
                  {room.players.map((p) => (
                    <div
                      key={p.id}
                      className="flex items-center justify-between rounded-lg bg-slate-900/90 px-3 py-2 text-xs"
                    >
                      <div className="flex items-center gap-2">
                        <span
                          className="h-2.5 w-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: p.color }}
                        />
                        <span className="font-semibold text-white">
                          {p.name}
                          {p.id === localPlayerId ? ' (You)' : ''}
                          {p.id === room.hostId ? ' · Host' : ''}
                        </span>
                      </div>
                      <div className="font-mono-tabular text-slate-300">
                        {p.strokes} strk · Total {p.totalScore}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Real-time Room Chat */}
              <div className="rounded-xl border border-white/10 bg-white/5 p-3 flex flex-col">
                <div className="text-xs font-semibold text-slate-300 mb-2">
                  OmniUser Chat
                </div>
                <div className="flex-1 space-y-1.5 max-h-36 overflow-y-auto mb-2 text-xs">
                  {room.chat.map((m) => (
                    <div key={m.id} className="leading-relaxed">
                      <span className="font-semibold" style={{ color: m.color }}>
                        {m.sender}:{' '}
                      </span>
                      <span className="text-slate-200">{m.text}</span>
                    </div>
                  ))}
                </div>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!chatText.trim()) return;
                    onSendChat(chatText.trim());
                    setChatText('');
                  }}
                  className="flex gap-1.5"
                >
                  <input
                    type="text"
                    value={chatText}
                    onChange={(e) => setChatText(e.target.value)}
                    placeholder="Message room..."
                    className="flex-1 rounded-lg border border-white/15 bg-slate-900 px-2.5 py-1.5 text-xs text-white outline-none focus:border-sky-400"
                  />
                  <button
                    type="submit"
                    className="rounded-lg bg-sky-500 p-1.5 text-slate-950 hover:bg-sky-400 cursor-pointer"
                  >
                    <Send className="h-3.5 w-3.5" />
                  </button>
                </form>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
