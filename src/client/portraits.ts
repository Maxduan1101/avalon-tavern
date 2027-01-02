import { animalArt, visibleOutfit } from "./animals";
import { isAnimal, AVATARS, avatarForSeat, type Avatar } from "../shared/tavern";
import type { RoleKey, ServantVariant } from "../shared/game";

const roleCells: Record<RoleKey, number> = {
  merlin: 0, percival: 1, servant: 2, morgana: 3,
  assassin: 4, minion: 5, mordred: 6, oberon: 7,
};

export function rolePortraitCell(role: RoleKey, servantVariant?: ServantVariant | null): number {
  if (role === "servant" && servantVariant === "female") return 8;
  return roleCells[role];
}

// Unassigned seats use the same public costume as the 3D stage.
export function seatPortraitCell(position: number): number {
  return AVATARS.indexOf(avatarForSeat(position));
}

export function seatPortraitMarkup(position: number, className = "", avatar?: Avatar): string {
  const cell = AVATARS.indexOf(visibleOutfit(avatar, position));
  const id = AVATARS[cell];
  if (isAnimal(id)) return `<span class="portrait public-portrait inn-art animal-art ${className}" style="--animal:url(${animalArt(id)})" aria-hidden="true"></span>`;
  return `<span class="portrait public-portrait inn-art ${AVATARS[cell] === "ice" ? "fumo-art " : ""}${className}" style="--portrait-x:${(cell % 3) * 50}%;--portrait-y:${Math.floor(cell / 3) * 50}%" aria-hidden="true"></span>`;
}

export function portraitMarkup(cell: number, className = ""): string {
  if (cell >= 8) return `<span class="portrait portrait-guest ${className}" style="--portrait-x:${(cell - 8) * 100}%;--portrait-y:0%" aria-hidden="true"></span>`;
  return `<span class="portrait ${className}" style="--portrait-x:${(cell % 4) * 100 / 3}%;--portrait-y:${Math.floor(cell / 4) * 100}%" aria-hidden="true"></span>`;
}
