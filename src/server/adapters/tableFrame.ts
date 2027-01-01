import type { TableDelta, TableFrame, TableView } from "../../shared/tableFrame";

// Only compare already-redacted view objects, never internal room/player records.
// Optional fields disappearing (e.g. recovery ending) require a replacement.
function diff<T extends object>(previous: T, next: T): Partial<T> | null {
  const patch: Partial<T> = {};
  const keys = Object.keys(previous) as (keyof T)[];
  if (keys.some(key => previous[key] !== undefined && next[key] === undefined)) return null;
  for (const key of Object.keys(next) as (keyof T)[]) {
    if (previous[key] !== next[key] && JSON.stringify(previous[key]) !== JSON.stringify(next[key])) {
      patch[key] = next[key];
    }
  }
  return patch;
}

export function buildFrame(before: TableView | undefined, current: TableView): TableFrame | null {
  const { room, personal } = current;
  if (!before || before.room.revision === undefined || before.room.roomCode !== room.roomCode ||
      before.room.instanceId !== room.instanceId || before.personal.playerId !== personal.playerId) return current;
  const previous = before.room;
  const update = diff(previous, room);
  const own = diff(before.personal, personal);
  if (!update || !own) return current;
  const frame: TableDelta = { base: before.room.revision, room: update };
  if (Object.keys(own).length) frame.personal = own;
  if (!Object.keys(update).length && !frame.personal) return null;

  // A ready toggle or costume change doesn't need the other nine seats.
  if (update.players && previous.players.length === room.players.length &&
      room.players.every((p, i) => previous.players[i].id === p.id)) {
    const seats: NonNullable<TableDelta["seats"]> = [];
    for (const [i, player] of room.players.entries()) {
      const change = diff(previous.players[i], player);
      if (!change) return current;
      if (Object.keys(change).length) seats.push([i, change]);
    }
    frame.seats = seats;
    delete update.players;
  }
  // Withdrawals and restarts can shorten history. Send its exact replacement then.
  if (update.history && previous.history.length < room.history.length &&
      previous.history.every((entry, i) => JSON.stringify(entry) === JSON.stringify(room.history[i]))) {
    frame.append = room.history.slice(previous.history.length);
    delete update.history;
  }
  return frame;
}
