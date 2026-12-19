import { Server, Socket } from 'socket.io';
import jwt from 'jsonwebtoken';
import { config } from '../config';
import { DataStore as db } from '../database/store';
import { CallsService as calls } from '../services/calls.service';
import { AccountTier, UserRole, CallRecord } from '../shared/types';

type Mode = 'audio' | 'video';
type Pair = {
  record: CallRecord;
  caller: Socket;
  recipients: Set<Socket>;
  answerer?: Socket;
  ready: Set<Socket>;
  timer?: NodeJS.Timeout;
};

export function setupLive(io: Server) {
  const live = io.of('/live');
  const waiting = new Map<string, { socket: Socket; mode: Mode }>();
  const pairs = new Map<string, Pair>();
  const devices = new Map<string, Set<Socket>>();
  const eligible = (s: Socket) => s.connected && !db.users.get(s.data.id)?.isBlocked &&
    s.data.expires > Date.now();
  const notify = (p: Pair, event: string, extra = {}) => {
    for (const s of [p.caller, ...p.recipients]) s.emit(event, { id: p.record.callId, ...extra });
  };
  function finish(p: Pair, reason: string) {
    if (!pairs.delete(p.record.callId)) return;
    clearTimeout(p.timer);
    calls.endCall(p.record.callId, p.record.callerId, reason);
    notify(p, 'finished', { reason });
  }
  function accept(p: Pair, s: Socket) {
    const { callId, type } = p.record;
    if (p.answerer || !p.recipients.has(s)) return;
    if (db.users.get(s.data.id)?.role === UserRole.CELEBRITY &&
        db.users.get(p.caller.data.id)?.tier !== AccountTier.PREMIUM_VIP)
      return finish(p, 'Premium membership required');
    if (!eligible(s) || !eligible(p.caller) || !calls.acceptCall(callId, s.data.id).success)
      return finish(p, 'Call unavailable');
    p.answerer = s;
    for (const other of p.recipients) {
      if (other !== s) other.emit('finished', { id: callId, reason: 'Answered elsewhere' });
    }
    p.recipients = new Set([s]);
    p.timer = setTimeout(() => finish(p, 'Media connection timed out'), 45000);
    for (const peer of [p.caller, s]) peer.emit('start', {
      id: callId, type, offerer: peer === p.caller, iceServers: config.rtcIceServers
    });
  }
  function begin(caller: Socket, targets: Socket[], type: Mode, random: boolean) {
    const calleeId = targets[0].data.id;
    const result = calls.initiateCall({ callerId: caller.data.id, calleeId, type });
    if (!result.call) {
      caller.emit('failed', result.error);
      if (random) targets[0].emit('failed', 'Match unavailable. Please try again.');
      return;
    }
    const record = result.call;
    // Live signaling and the history API never need either participant's number.
    record.callerPhone = record.calleePhone = '';
    const p: Pair = { record, caller, recipients: new Set(targets), ready: new Set() };
    pairs.set(record.callId, p);
    if (random) return accept(p, targets[0]);
    calls.setRingingTimeout(record.callId, () => finish(p, 'No answer'));
    caller.emit('ringing', { id: record.callId, type, name: record.calleeName });
    for (const s of targets) s.emit('incoming', { id: record.callId, type, name: record.callerName });
  }

  live.use((s, next) => {
    try {
      const claims = jwt.verify(s.handshake.auth.token, config.jwtSecret) as jwt.JwtPayload;
      const user = db.users.get(claims.userId);
      if (user && !user.isBlocked && claims.role === user.role && claims.exp) {
        s.data.id = user.id;
        s.data.expires = claims.exp * 1000;
        return next();
      }
    } catch {}
    next(new Error('Sign in again to use calls'));
  });
  const directory = () => live.emit('directory', [...db.users.values()]
    .filter(u => u.role === UserRole.CELEBRITY && !u.isBlocked)
    .map(u => ({ id: u.id, name: db.profiles.get(u.id)?.fullName,
      online: [...(devices.get(u.id) || [])].some(t => eligible(t) && !t.data.busy) })));
  live.on('connection', s => {
    const id: string = s.data.id;
    const user = db.users.get(id)!;
    const own = devices.get(id) || new Set<Socket>();
    own.add(s);
    devices.set(id, own);
    db.onlineUsers.add(id);
    const expire = setTimeout(() => s.disconnect(true), s.data.expires - Date.now());
    const current = () => pairs.get(calls.userCallMap.get(id) || '');
    const cancelSearch = () => {
      if (waiting.get(id)?.socket === s) waiting.delete(id);
    };
    s.on('available', value => { s.data.busy = value !== true; directory(); });
    s.on('dial', input => {
      const { type, creatorId, phone } = input || {};
      const fail = (message: string) => s.emit('failed', message);
      if (!eligible(s) || user.role !== UserRole.NORMAL || !['audio', 'video'].includes(type))
        return fail('Member account required');
      if (waiting.has(id) || calls.userCallMap.has(id)) return fail('Already waiting or in a call');
      if (creatorId || phone) {
        if (user.tier !== AccountTier.PREMIUM_VIP) return fail('Premium membership required');
        const creator = creatorId ? db.users.get(creatorId) :
          [...db.users.values()].find(u => u.phoneNumber === phone);
        if (!creator || creator.role !== UserRole.CELEBRITY || creator.isBlocked ||
            db.profiles.get(creator.id)?.callAvailable === false) return fail('Creator unavailable');
        const targets = [...(devices.get(creator.id) || [])].filter(t => eligible(t) && !t.data.busy);
        if (!targets.length) return fail('Creator offline or unavailable');
        return begin(s, targets, type, false);
      }
      for (const [other, entry] of waiting) {
        if (entry.mode !== type) continue;
        waiting.delete(other);
        if (!eligible(entry.socket) || calls.userCallMap.has(other)) {
          entry.socket.emit('failed', 'Match unavailable');
          continue;
        }
        return begin(s, [entry.socket], type, true);
      }
      waiting.set(id, { socket: s, mode: type });
    });
    s.on('accept', key => {
      const p = current();
      if (p && p.record.callId === key) accept(p, s);
    });
    s.on('leave', key => {
      cancelSearch();
      const p = current();
      if (!p || (key && key !== p.record.callId) || (p.caller !== s && !p.recipients.has(s))) return;
      finish(p, p.answerer ? 'Call ended' : p.caller === s ? 'Call cancelled' : 'Call declined');
    });
    s.on('signal', input => {
      const { id: key, description, candidate } = input || {};
      const p = current();
      if (!p?.answerer || p.record.callId !== key || !eligible(s)) return;
      const to = s === p.caller ? p.answerer : s === p.answerer ? p.caller : null;
      if (description && description.type !== (s === p.caller ? 'offer' : 'answer')) return;
      to?.emit('signal', { id: key, description, candidate });
    });
    s.on('media', key => {
      const p = current();
      if (!p?.answerer || key !== p.record.callId || (s !== p.caller && s !== p.answerer)) return;
      p.ready.add(s);
      if (p.ready.size === 2 && p.record.state === 'accepted') {
        clearTimeout(p.timer);
        calls.markConnected(key);
        notify(p, 'connected');
      }
    });
    s.on('disconnect', () => {
      clearTimeout(expire);
      cancelSearch();
      own.delete(s);
      directory();
      if (!own.size) { devices.delete(id); db.onlineUsers.delete(id); }
      const p = current();
      if (!p) return;
      if (p.caller === s || p.answerer === s || (p.recipients.delete(s) && !p.recipients.size))
        finish(p, 'Other participant disconnected');
    });
  });
}
