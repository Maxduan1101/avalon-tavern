import type { Avatar } from "./tavern";

/** The same visible nickname that restores a seat's tally, never a session key. */
export const nicknameKey = (name: string) => name.trim().toLocaleLowerCase();

export interface ScoreEntry {
  name: string;
  avatar: Avatar;
  wins: number;
  losses: number;
}

export interface LeaderboardPage {
  entries: (ScoreEntry & { rank: number })[];
  more: boolean;
}
