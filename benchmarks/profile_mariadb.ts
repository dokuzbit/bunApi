import * as mariadb from "mariadb";
import mysql from "mysql2/promise";
import { SQL } from "bun";

const CFG = {
    host: "localhost", port: 3306, user: "root",
    password: process.env.MARIADB_PASSWORD!, database: "benchmark_db",
};
const SEL = "SELECT * FROM benchmark_test WHERE value = ? LIMIT 1";

const sql = new SQL({ adapter: "mysql", hostname: CFG.host, port: CFG.port,
    username: CFG.user, password: CFG.password, database: CFG.database, max: 8 });
await sql`SELECT 1`;
const mc = await mariadb.createConnection(CFG);
const m2 = await mysql.createConnection(CFG);
const pool = mariadb.createPool({ ...CFG, connectionLimit: 8 });

// fixed table state: 1000 rows
await mc.query("TRUNCATE TABLE benchmark_test");
for (let s = 0; s < 1000; s += 500) {
    const ph = [], v = [];
    for (let i = 0; i < 500; i++) { ph.push("(?,?)"); v.push(`name_${s+i}`, s+i); }
    await mc.query(`INSERT INTO benchmark_test (name, value) VALUES ${ph.join(",")}`, v);
}

async function seq(label: string, exec: (i: number) => Promise<unknown>, N = 3000) {
    for (let i = 0; i < 500; i++) await exec(i);
    const c0 = process.cpuUsage(), t0 = performance.now();
    for (let i = 0; i < N; i++) await exec(i);
    const wall = performance.now() - t0, c = process.cpuUsage(c0);
    const cpuUs = (c.user + c.system) / N;
    console.log(`  ${label.padEnd(9)} ${(wall / N * 1000).toFixed(1).padStart(6)} us/op` +
        `   cpu ${cpuUs.toFixed(1).padStart(6)} us/op   busy ${((cpuUs / (wall / N * 1000)) * 100).toFixed(0).padStart(3)}%` +
        `   ${(N / wall * 1000).toFixed(0).padStart(6)} ops/s`);
}

// depth = how many queries are in flight at once
async function conc(label: string, exec: (i: number) => Promise<unknown>, depth: number, N = 6000) {
    for (let i = 0; i < 500; i++) await exec(i);
    const t0 = performance.now();
    for (let b = 0; b < N / depth; b++) {
        await Promise.all(Array.from({ length: depth }, (_, k) => exec(b * depth + k)));
    }
    const wall = performance.now() - t0;
    console.log(`  ${label.padEnd(9)} depth ${String(depth).padStart(2)}  ${(N / wall * 1000).toFixed(0).padStart(7)} ops/s`);
}

const bun = (i: number) => sql.unsafe(SEL, [i % 1000]);
const mar = (i: number) => mc.execute(SEL, [i % 1000]);
const my2 = (i: number) => m2.execute(SEL, [i % 1000]);
const marPool = (i: number) => pool.execute(SEL, [i % 1000]);

console.log("\n=== sequential (what the benchmark measures: one query at a time) ===");
for (const r of [1, 2]) { console.log(` run ${r}`); await seq("Bun SQL", bun); await seq("mariadb", mar); await seq("mysql2", my2); }

console.log("\n=== concurrent (queries in flight at once) ===");
for (const d of [1, 8, 32]) {
    await conc("Bun SQL", bun, d);
    await conc("mariadb*", marPool, d);
    await conc("mysql2", my2, d);
}
console.log("  (* mariadb needs a pool for real concurrency; one connection serialises)");

await sql.close(); await mc.end(); await m2.end(); await pool.end();
