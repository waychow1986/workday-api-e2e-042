// 本地端到端脚本用：在 dev 库中建 / 删一个隔离用的 schema。读取 AIDH_DEP_POSTGRES_*，不输出任何连接信息。
// 用法：node scripts/local-schema.mjs create|drop <schema>
import pg from 'pg';

const [op, schema] = process.argv.slice(2);
if (!['create', 'drop'].includes(op ?? '') || !/^[a-z_][a-z0-9_]{0,62}$/.test(schema ?? '')) {
  console.error('用法：node scripts/local-schema.mjs create|drop <schema>');
  process.exit(2);
}
const hostPort = process.env.AIDH_DEP_POSTGRES_HOST ?? '';
const m = /^(.+):(\d+)$/.exec(hostPort);
const client = new pg.Client({
  host: m ? m[1] : hostPort,
  port: m ? Number(m[2]) : 5432,
  database: process.env.AIDH_DEP_POSTGRES_DATABASE,
  user: process.env.AIDH_DEP_POSTGRES_USERNAME,
  password: process.env.AIDH_DEP_POSTGRES_PASSWORD,
  ssl: process.env.AIDH_DEP_POSTGRES_SSLMODE === 'require' ? { rejectUnauthorized: true } : false,
});
await client.connect();
try {
  if (op === 'create') await client.query(`CREATE SCHEMA "${schema}"`);
  else await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
} finally {
  await client.end();
}
