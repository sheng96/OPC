import Database from 'better-sqlite3';
const db = new Database(':memory:');
db.prepare('SELECT 1').get();
db.close();
