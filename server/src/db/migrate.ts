import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DB_PATH, migrate } from './index.js';

mkdirSync(dirname(DB_PATH), { recursive: true });
migrate();
console.log(`schema applied → ${DB_PATH}`);
