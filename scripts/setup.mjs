import { randomBytes } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';

const secret = () => randomBytes(18).toString('base64url');
const create = (file, text) => {
  if (!existsSync(file)) writeFileSync(file, text, { flag: 'wx', mode: 0o600 });
};
create('.env.admin', secret() + '\n');
create('.env', [
  'APP_MODE=lan', 'HOST=127.0.0.1', 'PORT=3000', 'PRIVATE_TABLE=1', 'TAVERN_ROOMS=1',
  'GAME_ACCESS_CODE=' + secret(),
  'ROOM_STORE_PATH=data/rooms.sqlite', 'ADMIN_FILE=.env.admin',
  'ADMIN_ORIGIN=http://127.0.0.1:3001', 'ADMIN_PORT=3001',
  'ADMIN_PEERS=127.0.0.1', ''
].join('\n'));
console.log('Local setup ready. See TAVERN_ROOMS in .env and the separate administrator password in .env.admin.');
