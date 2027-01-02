import { AVATARS, HOUSE_AVATARS, avatarForSeat, isAnimal, type Animal, type Avatar } from "../shared/tavern";

// Retain the original table's six wire IDs across reconnects and saved rooms.
export const cast = {
  pig: ["pig","小猪"], fox: ["fox","狐狸"], dog: ["dog","猎犬"],
  goat: ["bull","公牛"], rabbit: ["rabbit","白兔"], shark: ["rhino","犀牛"],
} as const satisfies Record<Animal, [string,string]>;

// Keep the network IDs stable even when joining a room with a different asset pack.
export const hasAnimalPack = import.meta.env?.VITE_ANIMAL_PACK !== "0";
export const outfits: readonly Avatar[] = hasAnimalPack ? AVATARS : HOUSE_AVATARS;
export function visibleOutfit(avatar: Avatar | undefined, seat=0): Avatar {
  return !avatar || (!hasAnimalPack && isAnimal(avatar)) ? avatarForSeat(seat) : avatar;
}

export const animalArt = (id: Animal) => `/assets/animals/${cast[id][0]}.png`;
