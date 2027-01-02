import type { HouseAvatar as Avatar } from "../../shared/tavern";
import { blushHead } from "./blush";
import { roseHead } from "./rose";
import { bunHead } from "./bun";
import { makeStreetHead } from "./streetHeads";
import { fumoHead } from "./fumo";
import { penguinHead } from "./penguin";
import { snowcatHead } from "./snowcat";
import { mossHead } from "./moss";

/** Origin at head centre. Upright Y, face toward +Z. */
export function makeHead(avatar: Avatar) {
  switch (avatar) {
    case "ice": return fumoHead();
    case "penguin": return penguinHead();
    case "blush": return blushHead();
    case "rose": return roseHead();
    case "bun": return bunHead();
    case "snowcat": return snowcatHead();
    case "moss": return mossHead();
    case "kid":
    case "phone": return makeStreetHead(avatar);
  }
}
